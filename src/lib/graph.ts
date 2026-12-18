// 關係圖資料結構 + JOIN 路徑推導
// 規則：關係係有方向嘅邊 many(fact) -> one(dimension)；filter 由 one 傳去 many，
// 所以 JOIN 一定由「多端」出發，沿住邊 LEFT JOIN 去「一端」。永遠唔會產生 cross join。
import type { Relationship } from "./types";

export interface JoinStep {
  rel: Relationship;
  /** 已經喺 FROM 入面嘅表（多端） */
  from: string;
  /** 新加入嘅表（一端） */
  to: string;
}

export interface JoinPlan {
  base: string;
  steps: JoinStep[];
  /** 所有參與 JOIN 嘅表（base 第一） */
  tables: string[];
  /** 唔係用戶直接拖入、但為咗連接而經過嘅表 */
  viaTables: string[];
}

export type JoinResult =
  | { ok: true; plan: JoinPlan }
  | { ok: false; anchor: string; unreachable: string[] };

export function planJoin(required: string[], rels: Relationship[], allTables: string[]): JoinResult {
  const req = Array.from(new Set(required));
  if (req.length === 0) return { ok: false, anchor: "", unreachable: [] };
  if (req.length === 1) {
    return { ok: true, plan: { base: req[0], steps: [], tables: [req[0]], viaTables: [] } };
  }

  const adj = new Map<string, Relationship[]>();
  for (const r of rels) {
    if (!adj.has(r.manyTable)) adj.set(r.manyTable, []);
    adj.get(r.manyTable)!.push(r);
  }

  type Cand = { base: string; cost: number; steps: JoinStep[]; reached: number; missing: string[] };
  let best: Cand | null = null;
  let bestPartial: Cand | null = null;

  for (const base of allTables) {
    const dist = new Map<string, number>([[base, 0]]);
    const parent = new Map<string, Relationship>();
    const queue = [base];
    while (queue.length) {
      const cur = queue.shift()!;
      for (const r of adj.get(cur) ?? []) {
        if (!dist.has(r.oneTable)) {
          dist.set(r.oneTable, dist.get(cur)! + 1);
          parent.set(r.oneTable, r);
          queue.push(r.oneTable);
        }
      }
    }
    const missing = req.filter((t) => !dist.has(t));
    const stepMap = new Map<string, JoinStep>();
    for (const t of req) {
      let cur = t;
      while (cur !== base && dist.has(cur)) {
        const r = parent.get(cur)!;
        if (!stepMap.has(cur)) stepMap.set(cur, { rel: r, from: r.manyTable, to: r.oneTable });
        cur = r.manyTable;
      }
    }
    const steps = Array.from(stepMap.values()).sort((a, b) => dist.get(a.to)! - dist.get(b.to)!);
    const cand: Cand = { base, cost: steps.length, steps, reached: req.length - missing.length, missing };
    if (missing.length === 0) {
      const better =
        !best ||
        cand.cost < best.cost ||
        (cand.cost === best.cost && req.includes(cand.base) && !req.includes(best.base));
      if (better) best = cand;
    } else if (!bestPartial || cand.reached > bestPartial.reached) {
      if (req.includes(base)) bestPartial = cand;
    }
  }

  if (best) {
    const tables = [best.base, ...best.steps.map((s) => s.to)];
    return {
      ok: true,
      plan: {
        base: best.base,
        steps: best.steps,
        tables,
        viaTables: tables.filter((t) => !req.includes(t)),
      },
    };
  }
  const p = bestPartial;
  return { ok: false, anchor: p ? p.base : req[0], unreachable: p ? p.missing : req.slice(1) };
}

/** 加入呢條關係會唔會形成循環（one 端可以沿關係去返 many 端） */
export function wouldCreateCycle(rels: Relationship[], manyTable: string, oneTable: string): boolean {
  // 新邊 many -> one；若 one 可到達 many 就會循環
  const seen = new Set<string>([oneTable]);
  const stack = [oneTable];
  while (stack.length) {
    const cur = stack.pop()!;
    if (cur === manyTable) return true;
    for (const r of rels) {
      if (r.manyTable === cur && !seen.has(r.oneTable)) {
        seen.add(r.oneTable);
        stack.push(r.oneTable);
      }
    }
  }
  return false;
}

/** 屬於「事實表」：至少有一條關係係多端 */
export function factTables(rels: Relationship[]): Set<string> {
  return new Set(rels.map((r) => r.manyTable));
}
