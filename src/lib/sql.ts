// SQL 生成器：將 Rows / Columns / Values / Filters / 度量 翻譯成 DuckDB SQL
// 所有計算（JOIN、聚合、篩選、排序、樞紐展開）都由 DuckDB 執行，主執行緒只負責組字串。
import { astToSql, collectRefs, parseExpr } from "./measure-expr";
import { planJoin, type JoinPlan } from "./graph";
import type {
  Agg,
  BaseMeasure,
  ColType,
  FieldRef,
  FilterSpec,
  Measure,
  MeasureCondition,
  NumFormat,
  Relationship,
  ReportConfig,
  TableMeta,
  ValueSpec,
} from "./types";
import { AGG_SHORT } from "./types";

export interface Model {
  tables: TableMeta[];
  relationships: Relationship[];
  measures: Measure[];
}

export class ReportError extends Error {
  kind: "incomplete" | "nopath" | "invalid";
  constructor(kind: "incomplete" | "nopath" | "invalid", message: string) {
    super(message);
    this.kind = kind;
  }
}

export const BLANK = "(空白)";
export const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
export const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;
export const ref = (t: string, c: string) => `${q(t)}.${q(c)}`;

export function colType(model: Model, table: string, column: string): ColType {
  const t = model.tables.find((x) => x.name === table);
  const c = t?.columns.find((x) => x.name === column);
  if (!c) throw new ReportError("invalid", `搵唔到欄位「${table}.${column}」，可能係表或欄位已被移除。`);
  return c.type;
}

export function findMeasure(model: Model, nameOrId: string): Measure | undefined {
  const key = nameOrId.trim().toLowerCase();
  return model.measures.find((m) => m.id === nameOrId || m.name.trim().toLowerCase() === key);
}

// ---------- 欄位 / 度量 ----------
export function fieldExpr(model: Model, f: FieldRef): string {
  const type = colType(model, f.table, f.column);
  const r = ref(f.table, f.column);
  if (type === "date" && f.grain) {
    switch (f.grain) {
      case "day":
        return `strftime(${r}, '%Y-%m-%d')`;
      case "month":
        return `strftime(${r}, '%Y-%m')`;
      case "year":
        return `strftime(${r}, '%Y')`;
      case "quarter":
        return `(strftime(${r}, '%Y') || '-Q' || CAST(quarter(${r}) AS VARCHAR))`;
    }
  }
  return r;
}

export const fieldKeyExpr = (model: Model, f: FieldRef) =>
  `COALESCE(CAST(${fieldExpr(model, f)} AS VARCHAR), ${lit(BLANK)})`;

function condSql(model: Model, c: MeasureCondition): string {
  const type = colType(model, c.table, c.column);
  const r = ref(c.table, c.column);
  if (c.op === "contains") return `CAST(${r} AS VARCHAR) ILIKE ${lit("%" + c.value + "%")}`;
  let v: string;
  if (type === "number") {
    const n = Number(c.value);
    if (c.value.trim() === "" || !Number.isFinite(n))
      throw new ReportError("invalid", `條件「${c.table}.${c.column} ${c.op} ${c.value}」嘅值唔係數字。`);
    v = String(n);
  } else if (type === "date") {
    v = `CAST(${lit(c.value)} AS DATE)`;
  } else v = lit(c.value);
  return `${r} ${c.op} ${v}`;
}

function baseAggSql(model: Model, m: Pick<BaseMeasure, "table" | "column" | "agg" | "conditions">, extra: string[]): string {
  const type = colType(model, m.table, m.column);
  if ((m.agg === "sum" || m.agg === "avg" || m.agg === "min" || m.agg === "max") && type !== "number") {
    throw new ReportError(
      "invalid",
      `「${m.table}.${m.column}」係${type === "date" ? "日期" : "文字"}欄位，唔可以做「${AGG_SHORT[m.agg]}」。請改用「計數」或「相異計數」，或者揀數字欄位。`,
    );
  }
  const conds = [...extra, ...m.conditions.map((c) => condSql(model, c))];
  const r = ref(m.table, m.column);
  const x = m.agg === "count" || m.agg === "distinct" ? r : `CAST(${r} AS DOUBLE)`;
  const inner = conds.length ? `CASE WHEN ${conds.join(" AND ")} THEN ${x} END` : x;
  switch (m.agg) {
    case "sum":
      return `SUM(${inner})`;
    case "count":
      return `COUNT(${inner})`;
    case "avg":
      return `AVG(${inner})`;
    case "min":
      return `MIN(${inner})`;
    case "max":
      return `MAX(${inner})`;
    case "distinct":
      return `COUNT(DISTINCT ${inner})`;
  }
}

export function measureSql(model: Model, m: Measure, extra: string[], stack: string[] = []): string {
  if (stack.includes(m.id)) throw new ReportError("invalid", `度量「${m.name}」之間有循環引用。`);
  if (m.kind === "base") return baseAggSql(model, m, extra);
  const parsed = parseExpr(m.expr);
  if (!parsed.ok) throw new ReportError("invalid", `度量「${m.name}」公式有誤：${parsed.error}`);
  return astToSql(parsed.ast, (name) => {
    const target = findMeasure(model, name);
    if (!target) throw new ReportError("invalid", `度量「${m.name}」引用咗唔存在嘅度量 [${name}]。`);
    return measureSql(model, target, extra, [...stack, m.id]);
  });
}

export function measureTables(model: Model, m: Measure, stack: string[] = []): string[] {
  if (stack.includes(m.id)) return [];
  if (m.kind === "base") return Array.from(new Set([m.table, ...m.conditions.map((c) => c.table)]));
  const parsed = parseExpr(m.expr);
  if (!parsed.ok) return [];
  const out: string[] = [];
  for (const name of collectRefs(parsed.ast)) {
    const t = findMeasure(model, name);
    if (t) out.push(...measureTables(model, t, [...stack, m.id]));
  }
  return Array.from(new Set(out));
}

export function valueSqlExpr(model: Model, v: ValueSpec, extra: string[]): string {
  if (v.kind === "measure") {
    const m = model.measures.find((x) => x.id === v.measureId);
    if (!m) throw new ReportError("invalid", "報表引用咗已刪除嘅度量。");
    return `CAST(${measureSql(model, m, extra)} AS DOUBLE)`;
  }
  const agg = v.agg ?? "sum";
  return `CAST(${baseAggSql(model, { table: v.table!, column: v.column!, agg, conditions: [] }, extra)} AS DOUBLE)`;
}

export function valueLabel(model: Model, v: ValueSpec): string {
  if (v.kind === "measure") return model.measures.find((m) => m.id === v.measureId)?.name ?? "（已刪除度量）";
  return `${v.column}（${AGG_SHORT[v.agg ?? "sum"]}）`;
}

export function valueFormat(model: Model, v: ValueSpec): NumFormat {
  if (v.kind === "measure") return model.measures.find((m) => m.id === v.measureId)?.format ?? "number";
  return v.agg === "avg" ? "decimal" : "number";
}

// ---------- 篩選 ----------
export const isFilterActive = (f: FilterSpec) =>
  f.mode === "in" ? f.values.length > 0 : Boolean((f.min ?? "").trim() || (f.max ?? "").trim());

function filterSql(model: Model, f: FilterSpec): string {
  const type = colType(model, f.table, f.column);
  const r = ref(f.table, f.column);
  if (f.mode === "in") {
    return `COALESCE(CAST(${r} AS VARCHAR), ${lit(BLANK)}) IN (${f.values.map(lit).join(", ")})`;
  }
  const parts: string[] = [];
  const conv = (s: string) => {
    if (type === "number") {
      const n = Number(s);
      if (!Number.isFinite(n)) throw new ReportError("invalid", `篩選「${f.table}.${f.column}」嘅範圍值「${s}」唔係數字。`);
      return String(n);
    }
    if (type === "date") return `CAST(${lit(s)} AS DATE)`;
    return lit(s);
  };
  if ((f.min ?? "").trim()) parts.push(`${r} >= ${conv(f.min!.trim())}`);
  if ((f.max ?? "").trim()) parts.push(`${r} <= ${conv(f.max!.trim())}`);
  return parts.join(" AND ");
}

// ---------- 規劃 JOIN ----------
export interface Planned {
  plan: JoinPlan;
  required: string[];
}

export function requiredTables(model: Model, report: ReportConfig): string[] {
  const set = new Set<string>();
  report.rows.forEach((f) => set.add(f.table));
  report.columns.forEach((f) => set.add(f.table));
  report.filters.filter(isFilterActive).forEach((f) => set.add(f.table));
  for (const v of report.values) {
    if (v.kind === "field" && v.table) set.add(v.table);
    if (v.kind === "measure") {
      const m = model.measures.find((x) => x.id === v.measureId);
      if (m) measureTables(model, m).forEach((t) => set.add(t));
    }
  }
  return Array.from(set);
}

export function planReport(model: Model, report: ReportConfig): Planned {
  if (report.values.length === 0) {
    throw new ReportError("incomplete", "請由左側欄位列表拖一個欄位或度量入「Values」，先可以產生報表。");
  }
  const required = requiredTables(model, report);
  if (required.length === 0) throw new ReportError("incomplete", "報表未有任何欄位。");
  for (const t of required) {
    if (!model.tables.some((x) => x.name === t)) {
      throw new ReportError("invalid", `報表用到嘅表「${t}」已被移除，請由報表拿走相關欄位。`);
    }
  }
  const res = planJoin(required, model.relationships, model.tables.map((t) => t.name));
  if (!res.ok) {
    const describe = (table: string) => {
      const f =
        [...report.rows, ...report.columns].find((x) => x.table === table) ??
        report.values.find((x) => x.kind === "field" && x.table === table) ??
        report.filters.find((x) => x.table === table);
      if (f && "column" in f && f.column) return `${table}.${f.column}`;
      const m = report.values.find((v) => {
        if (v.kind !== "measure") return false;
        const mm = model.measures.find((x) => x.id === v.measureId);
        return mm ? measureTables(model, mm).includes(table) : false;
      });
      if (m) return `度量「${valueLabel(model, m)}」（用到「${table}」）`;
      return table;
    };
    const u = res.unreachable[0] ?? "";
    throw new ReportError(
      "nopath",
      `呢兩個欄位冇關係連接：「${describe(res.anchor)}」同「${describe(u)}」。請去「② 關係」頁，將相關嘅表連起嚟（拖欄位到對應欄位），或者由報表移除其中一個欄位。`,
    );
  }
  return { plan: res.plan, required };
}

export function buildFrom(plan: JoinPlan): string {
  let s = `FROM ${q(plan.base)}`;
  for (const st of plan.steps) {
    s += ` LEFT JOIN ${q(st.to)} ON ${ref(st.from, st.rel.manyColumn)} = ${ref(st.to, st.rel.oneColumn)}`;
  }
  return s;
}

function whereOf(model: Model, report: ReportConfig, extra: string[] = []): string {
  const parts = report.filters.filter(isFilterActive).map((f) => `(${filterSql(model, f)})`);
  parts.push(...extra);
  return parts.length ? `WHERE ${parts.join(" AND ")}` : "";
}

export const MAX_COMBOS = 40;
export const MAX_PIVOT_ROWS = 5000;

export function buildComboSql(model: Model, report: ReportConfig, plan: JoinPlan): string | null {
  if (report.columns.length === 0) return null;
  const keys = report.columns.map((f, i) => `${fieldKeyExpr(model, f)} AS k${i}`);
  const raws = report.columns.map((f) => fieldExpr(model, f));
  return `SELECT ${keys.join(", ")} ${buildFrom(plan)} ${whereOf(model, report)} GROUP BY ${raws.join(", ")} ORDER BY ${raws.join(", ")} LIMIT ${MAX_COMBOS + 1}`;
}

export interface PivotColumn {
  alias: string;
  kind: "row" | "value";
  header: string[];
  label: string;
  format: NumFormat;
  /** 欄位組合（對應 Columns 欄位值），用於 drill-down */
  combo?: string[];
}

export interface BuiltReport {
  sql: string;
  /** 匯出用（無行數上限） */
  exportSql: string;
  totalSql: string | null;
  columns: PivotColumn[];
}

export function buildPivot(
  model: Model,
  report: ReportConfig,
  plan: JoinPlan,
  combos: string[][] | null,
): BuiltReport {
  const colsMeta: PivotColumn[] = [];
  const selects: string[] = [];
  const valueSelects: string[] = [];
  report.rows.forEach((f, i) => {
    selects.push(`${fieldKeyExpr(model, f)} AS ${q(`r${i}`)}`);
    colsMeta.push({
      alias: `r${i}`,
      kind: "row",
      header: [f.column],
      label: f.grain ? `${f.column}（${{ day: "日", month: "月", quarter: "季", year: "年" }[f.grain]}）` : f.column,
      format: "number",
    });
  });
  const comboList: string[][] = combos && combos.length ? combos : [[]];
  const hasCols = report.columns.length > 0;
  comboList.forEach((combo, j) => {
    const extra = combo.map((val, k) => `${fieldKeyExpr(model, report.columns[k])} = ${lit(val)}`);
    report.values.forEach((v, i) => {
      const alias = hasCols ? `c${j}_v${i}` : `v${i}`;
      const label = valueLabel(model, v);
      const sel = `${valueSqlExpr(model, v, extra)} AS ${q(alias)}`;
      selects.push(sel);
      valueSelects.push(sel);
      colsMeta.push({
        alias,
        kind: "value",
        header: [...combo, label],
        label: [...combo, label].join(" · "),
        format: valueFormat(model, v),
        combo: hasCols ? combo : undefined,
      });
    });
  });

  const from = buildFrom(plan);
  const where = whereOf(model, report);
  const rawRows = report.rows.map((f) => fieldExpr(model, f));
  const group = rawRows.length ? `GROUP BY ${rawRows.join(", ")}` : "";
  let order = "";
  const sortCol = report.sort ? colsMeta.find((c) => c.alias === report.sort!.key) : undefined;
  if (sortCol) order = `ORDER BY ${q(sortCol.alias)} ${report.sort!.dir === "desc" ? "DESC" : "ASC"} NULLS LAST`;
  else if (rawRows.length) order = `ORDER BY ${rawRows.join(", ")}`;

  const body = `SELECT ${selects.join(", ")} ${from} ${where} ${group} ${order}`;
  const sql = `${body} LIMIT ${MAX_PIVOT_ROWS + 1}`;
  const totalSql = rawRows.length ? `SELECT ${valueSelects.join(", ")} ${from} ${where}` : null;
  return { sql, exportSql: body, totalSql, columns: colsMeta };
}

/** Drill-down：返回組成某個 pivot 儲存格（或某行）嘅明細行（包含所有 JOIN 表嘅欄位） */
export function buildDetailSql(
  model: Model,
  report: ReportConfig,
  plan: JoinPlan,
  rowVals: string[] | null,
  combo: string[] | null,
): string {
  const selects: string[] = [];
  for (const t of plan.tables) {
    const meta = model.tables.find((x) => x.name === t);
    if (!meta) continue;
    for (const c of meta.columns) selects.push(`${ref(t, c.name)} AS ${q(plan.tables.length > 1 ? `${t}.${c.name}` : c.name)}`);
  }
  const extra: string[] = [];
  if (rowVals) rowVals.forEach((v, i) => extra.push(`${fieldKeyExpr(model, report.rows[i])} = ${lit(v)}`));
  if (combo) combo.forEach((v, i) => extra.push(`${fieldKeyExpr(model, report.columns[i])} = ${lit(v)}`));
  return `SELECT ${selects.join(", ")} ${buildFrom(plan)} ${whereOf(model, report, extra)} LIMIT 5001`;
}

export function buildIntegritySql(plan: JoinPlan): string | null {
  if (plan.steps.length === 0) return null;
  return `SELECT (SELECT count(*) FROM ${q(plan.base)}) AS base_rows, (SELECT count(*) ${buildFrom(plan)}) AS joined_rows`;
}

export function buildMatchSql(rel: Relationship): string {
  return `SELECT count(${ref(rel.manyTable, rel.manyColumn)}) AS keyed, count(${ref(rel.oneTable, rel.oneColumn)}) AS matched, count(*) AS total FROM ${q(rel.manyTable)} LEFT JOIN ${q(rel.oneTable)} ON ${ref(rel.manyTable, rel.manyColumn)} = ${ref(rel.oneTable, rel.oneColumn)}`;
}

export function aggAllowed(type: ColType): Agg[] {
  return type === "number" ? ["sum", "count", "avg", "min", "max", "distinct"] : ["count", "distinct"];
}
