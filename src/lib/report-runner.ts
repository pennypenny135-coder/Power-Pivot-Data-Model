// 執行報表：規劃 JOIN → 取得欄位組合 → 生成 SQL → 喺 DuckDB Worker 執行 → 完整性檢查
import { getEngine } from "./engine-client";
import type { QueryResult } from "./protocol";
import {
  MAX_COMBOS,
  MAX_PIVOT_ROWS,
  ReportError,
  buildComboSql,
  buildDetailSql,
  buildIntegritySql,
  buildMatchSql,
  buildPivot,
  isFilterActive,
  planReport,
  type BuiltReport,
  type Model,
} from "./sql";
import type { JoinPlan } from "./graph";
import type { ReportConfig } from "./types";

export interface ReportResult {
  plan: JoinPlan;
  built: BuiltReport;
  main: QueryResult;
  total: QueryResult | null;
  warnings: string[];
  infos: string[];
  rowsTruncated: boolean;
  ms: number;
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

export async function runReport(model: Model, report: ReportConfig): Promise<ReportResult> {
  const t0 = performance.now();
  const engine = getEngine();
  const { plan } = planReport(model, report);
  const warnings: string[] = [];
  const infos: string[] = [];

  let combos: string[][] | null = null;
  const comboSql = buildComboSql(model, report, plan);
  if (comboSql) {
    const r = await engine.query(comboSql, MAX_COMBOS + 1);
    combos = r.rows.slice(0, MAX_COMBOS).map((row) => row.map((x) => String(x)));
    if (r.totalRows > MAX_COMBOS) {
      infos.push(`Columns 嘅組合太多，只顯示首 ${MAX_COMBOS} 個。建議加篩選或改用日期粒度（月／年）。`);
    }
  }
  const built = buildPivot(model, report, plan, combos);
  const [main, total] = await Promise.all([
    engine.query(built.sql, MAX_PIVOT_ROWS + 1),
    built.totalSql ? engine.query(built.totalSql, 1) : Promise.resolve(null),
  ]);
  const rowsTruncated = main.totalRows > MAX_PIVOT_ROWS;
  if (rowsTruncated) {
    infos.push(`結果超過 ${MAX_PIVOT_ROWS.toLocaleString()} 行，只顯示首 ${MAX_PIVOT_ROWS.toLocaleString()} 行。請加入篩選或減少 Rows 欄位。`);
  }
  if (plan.viaTables.length) {
    infos.push(`已自動經由「${plan.viaTables.join("」、「")}」連接相關嘅表（最短關係路徑）。`);
  }

  // 完整性檢查（數據翻倍／配對率）
  const integ = buildIntegritySql(plan);
  if (integ) {
    try {
      const r = await engine.query(integ, 1);
      const base = Number(r.rows[0][0]);
      const joined = Number(r.rows[0][1]);
      if (joined > base) {
        warnings.push(
          `疑似數據翻倍：「${plan.base}」有 ${base.toLocaleString()} 行，JOIN 後變成 ${joined.toLocaleString()} 行。通常代表某條關係方向錯誤或「一端」欄位有重複值，請去「② 關係」頁檢視關係方向。`,
        );
      }
    } catch {
      /* 完整性檢查失敗唔影響報表 */
    }
  }
  const matchInfo: string[] = [];
  for (const st of plan.steps) {
    try {
      const r = await engine.query(buildMatchSql(st.rel), 1);
      const keyed = Number(r.rows[0][0]);
      const matched = Number(r.rows[0][1]);
      const totalRows = Number(r.rows[0][2]);
      if (matched < totalRows) {
        const miss = totalRows - matched;
        matchInfo.push(
          `「${st.rel.manyTable}.${st.rel.manyColumn}」有 ${miss.toLocaleString()} 行（${pct(miss / Math.max(totalRows, 1))}）喺「${st.rel.oneTable}」搵唔到對應值，會顯示為「(空白)」。`,
        );
      }
      if (main.totalRows === 0 && keyed > 0 && matched === 0) {
        warnings.push(
          `「${st.rel.manyTable}.${st.rel.manyColumn}」同「${st.rel.oneTable}.${st.rel.oneColumn}」完全配對唔到。請檢查兩邊值格式（空格、前導零、數字／文字）。`,
        );
      }
    } catch {
      /* ignore */
    }
  }
  if (main.totalRows === 0) {
    const hasFilter = report.filters.some(isFilterActive);
    warnings.push(
      hasFilter
        ? "結果係空嘅：目前篩選條件可能太嚴，冇任何資料符合。建議放寬或清除篩選。"
        : "結果係空嘅：JOIN 後冇資料。請檢查關係欄位嘅值係咪真係配對到，或者資料表本身有冇資料。",
    );
  } else {
    warnings.push(...matchInfo.map((m) => `配對提示：${m}`));
  }

  return { plan, built, main, total, warnings, infos, rowsTruncated, ms: Math.round(performance.now() - t0) };
}

export async function runDetail(
  model: Model,
  report: ReportConfig,
  rowVals: string[] | null,
  combo: string[] | null,
): Promise<{ result: QueryResult; sql: string }> {
  const { plan } = planReport(model, report);
  const sql = buildDetailSql(model, report, plan, rowVals, combo);
  const result = await getEngine().query(sql, 5000);
  return { result, sql };
}

export { ReportError };
