// 關係檢查：基數（一對多）、類型、配對率、循環、自動偵測建議
import { getEngine } from "./engine-client";
import { wouldCreateCycle } from "./graph";
import { buildMatchSql, q, ref } from "./sql";
import { MAX_RELATIONSHIPS, type ColType, type Relationship, type TableMeta } from "./types";

export interface ColRef {
  table: string;
  column: string;
}

export interface SideStats {
  total: number;
  nonNull: number;
  distinct: number;
  unique: boolean;
}

export interface DirOption {
  many: ColRef;
  one: ColRef;
  keyed: number;
  matched: number;
  matchRate: number; // 0..1
  /** 此方向嘅阻止原因（若有） */
  blocked?: string;
}

export interface RelAnalysis {
  a: ColRef & { type: ColType; stats: SideStats };
  b: ColRef & { type: ColType; stats: SideStats };
  /** 整體阻止原因（若有） */
  blocked?: string;
  options: DirOption[];
}

const TYPE_ZH: Record<ColType, string> = { text: "文字", number: "數字", date: "日期" };

const statsCache = new Map<string, Promise<SideStats>>();
export function clearStatsCache() {
  statsCache.clear();
}

async function sideStats(c: ColRef, rowSig: number): Promise<SideStats> {
  const key = `${c.table}\u0000${c.column}\u0000${rowSig}`;
  let p = statsCache.get(key);
  if (!p) {
    p = getEngine()
      .query(
        `SELECT count(*) AS total, count(${ref(c.table, c.column)}) AS nn, count(DISTINCT ${ref(c.table, c.column)}) AS d FROM ${q(c.table)}`,
        1,
      )
      .then((r) => {
        const [total, nn, d] = r.rows[0].map(Number);
        return { total, nonNull: nn, distinct: d, unique: nn > 0 && d === nn };
      });
    statsCache.set(key, p);
  }
  return p;
}

function colType(tables: TableMeta[], c: ColRef): ColType {
  return tables.find((t) => t.name === c.table)?.columns.find((x) => x.name === c.column)?.type ?? "text";
}

async function matchRate(many: ColRef, one: ColRef) {
  const rel: Relationship = {
    id: "tmp",
    manyTable: many.table,
    manyColumn: many.column,
    oneTable: one.table,
    oneColumn: one.column,
  };
  const r = await getEngine().query(buildMatchSql(rel), 1);
  const keyed = Number(r.rows[0][0]);
  const matched = Number(r.rows[0][1]);
  return { keyed, matched, rate: keyed > 0 ? matched / keyed : 0 };
}

export async function analyzeRelationship(
  tables: TableMeta[],
  rels: Relationship[],
  a: ColRef,
  b: ColRef,
): Promise<RelAnalysis> {
  const ta = colType(tables, a);
  const tb = colType(tables, b);
  const sig = (c: ColRef) => tables.find((t) => t.name === c.table)?.rowCount ?? 0;
  const [sa, sb] = await Promise.all([sideStats(a, sig(a)), sideStats(b, sig(b))]);
  const base: RelAnalysis = {
    a: { ...a, type: ta, stats: sa },
    b: { ...b, type: tb, stats: sb },
    options: [],
  };

  if (a.table === b.table) {
    base.blocked = "兩個欄位喺同一張表，關係只可以連接唔同嘅表。";
    return base;
  }
  if (rels.length >= MAX_RELATIONSHIPS) {
    base.blocked = `關係數目已達上限（${MAX_RELATIONSHIPS} 條），請先刪除唔需要嘅關係。`;
    return base;
  }
  if (rels.some((r) => (r.manyTable === a.table && r.oneTable === b.table) || (r.manyTable === b.table && r.oneTable === a.table))) {
    base.blocked = `「${a.table}」同「${b.table}」之間已經有關係。為避免 JOIN 路徑含糊，兩張表之間只可以有一條關係；請先刪除舊關係。`;
    return base;
  }
  if (ta !== tb) {
    base.blocked = `欄位類型唔配對：「${a.table}.${a.column}」係${TYPE_ZH[ta]}，「${b.table}.${b.column}」係${TYPE_ZH[tb]}。建議喺 Excel 將兩邊統一做相同格式（例如全部設為文字或全部設為數字）後重新上載。`;
    return base;
  }
  if (!sa.unique && !sb.unique) {
    base.blocked = `呢個係「多對多」關係，唔可以建立。原因：「${a.table}.${a.column}」有 ${sa.nonNull - sa.distinct} 個重複值，「${b.table}.${b.column}」亦有 ${sb.nonNull - sb.distinct} 個重複值，兩邊都唔係唯一。若 JOIN 多對多，每個重複值會互相配對，令數字倍增、結果錯誤。建議：加一張「維度表」（每個值只出現一次，例如產品清單），再將兩張表分別連去維度表。`;
    return base;
  }

  // 一端欄位必須唯一
  const cands: { many: ColRef; one: ColRef; manyRows: number; oneRows: number }[] = [];
  if (sb.unique) cands.push({ many: a, one: b, manyRows: sa.total, oneRows: sb.total });
  if (sa.unique) cands.push({ many: b, one: a, manyRows: sb.total, oneRows: sa.total });
  if (cands.length === 2) {
    // 兩邊都唯一（一對一）：「一端」放喺行數較少嘅表
    cands.sort((x, y) => x.oneRows - y.oneRows);
  }
  for (const c of cands) {
    const m = await matchRate(c.many, c.one);
    const opt: DirOption = { many: c.many, one: c.one, keyed: m.keyed, matched: m.matched, matchRate: m.rate };
    if (wouldCreateCycle(rels, c.many.table, c.one.table)) {
      opt.blocked = "呢個方向會令關係形成循環（A→B→…→A），報表 JOIN 會變得含糊，所以唔可以建立。";
    } else if (m.keyed > 0 && m.matched === 0) {
      opt.blocked = `「${c.many.table}.${c.many.column}」同「${c.one.table}.${c.one.column}」完全冇配對到任何值。請檢查兩邊嘅值格式係咪一致（例如前導零、空格、大細階、數字 vs 文字）。`;
    } else if (m.keyed === 0) {
      opt.blocked = `「${c.many.table}.${c.many.column}」冇任何非空值，唔可以用嚟建立關係。`;
    }
    base.options.push(opt);
  }
  return base;
}

export interface Suggestion {
  key: string;
  many: ColRef;
  one: ColRef;
  matchRate: number;
}

export const pairKey = (a: ColRef, b: ColRef) =>
  [`${a.table}.${a.column}`, `${b.table}.${b.column}`].sort().join("|");

export async function detectSuggestions(
  tables: TableMeta[],
  rels: Relationship[],
  rejected: Set<string>,
): Promise<Suggestion[]> {
  const out: Suggestion[] = [];
  let virtual = [...rels];
  for (let i = 0; i < tables.length; i++) {
    for (let j = i + 1; j < tables.length; j++) {
      const A = tables[i];
      const B = tables[j];
      if (virtual.some((r) => (r.manyTable === A.name && r.oneTable === B.name) || (r.manyTable === B.name && r.oneTable === A.name))) continue;
      let best: Suggestion | null = null;
      for (const ca of A.columns) {
        const cb = B.columns.find((x) => x.name.trim().toLowerCase() === ca.name.trim().toLowerCase() && x.type === ca.type);
        if (!cb) continue;
        const a = { table: A.name, column: ca.name };
        const b = { table: B.name, column: cb.name };
        const key = pairKey(a, b);
        if (rejected.has(key)) continue;
        try {
          const an = await analyzeRelationship(tables, virtual, a, b);
          if (an.blocked) continue;
          const opt = an.options.find((o) => !o.blocked);
          if (!opt) continue;
          if (!best || opt.matchRate > best.matchRate) best = { key, many: opt.many, one: opt.one, matchRate: opt.matchRate };
        } catch {
          /* 忽略單一欄位分析失敗 */
        }
      }
      if (best && virtual.length < MAX_RELATIONSHIPS) {
        out.push(best);
        virtual = [
          ...virtual,
          { id: "v", manyTable: best.many.table, manyColumn: best.many.column, oneTable: best.one.table, oneColumn: best.one.column },
        ];
      }
    }
  }
  return out;
}
