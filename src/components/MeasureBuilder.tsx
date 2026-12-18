"use client";
import { useMemo, useState } from "react";
import { factTables } from "@/lib/graph";
import { collectRefs, parseExpr } from "@/lib/measure-expr";
import { findMeasure, measureSql } from "@/lib/sql";
import { useStudio } from "@/lib/store";
import {
  AGG_LABEL,
  uid,
  type Agg,
  type CondOp,
  type Measure,
  type MeasureCondition,
  type NumFormat,
} from "@/lib/types";
import { Banner, Btn, Modal } from "./ui";

const OPS: { v: CondOp; label: string }[] = [
  { v: "=", label: "等於 =" },
  { v: "<>", label: "不等於 ≠" },
  { v: ">", label: "大於 >" },
  { v: ">=", label: "大於或等於 ≥" },
  { v: "<", label: "細於 <" },
  { v: "<=", label: "細於或等於 ≤" },
  { v: "contains", label: "包含文字" },
];

const sel = "w-full rounded-md border border-slate-600 bg-slate-900 px-2 py-1.5 text-sm text-slate-100";

export default function MeasureBuilder({ editing, onClose }: { editing: Measure | null; onClose: () => void }) {
  const { model, tables, relationships, measures, saveMeasure, notify } = useStudio();
  const factNames = useMemo(() => {
    const f = factTables(relationships);
    return f.size ? tables.filter((t) => f.has(t.name)).map((t) => t.name) : tables.map((t) => t.name);
  }, [relationships, tables]);

  const [kind, setKind] = useState<"base" | "derived">(editing?.kind ?? "base");
  const [name, setName] = useState(editing?.name ?? "");
  const [format, setFormat] = useState<NumFormat>(editing?.format ?? "number");
  const b = editing?.kind === "base" ? editing : null;
  const [table, setTable] = useState(b?.table ?? factNames[0] ?? "");
  const [agg, setAgg] = useState<Agg>(b?.agg ?? "sum");
  const [column, setColumn] = useState(b?.column ?? "");
  const [conds, setConds] = useState<MeasureCondition[]>(b?.conditions ?? []);
  const [expr, setExpr] = useState(editing?.kind === "derived" ? editing.expr : "");

  const tbl = tables.find((t) => t.name === table);
  const needNumber = agg !== "count" && agg !== "distinct";
  const colChoices = (tbl?.columns ?? []).filter((c) => !needNumber || c.type === "number");
  const effColumn = colChoices.some((c) => c.name === column) ? column : colChoices[0]?.name ?? "";

  const draft: Measure | null = useMemo(() => {
    const id = editing?.id ?? "draft";
    if (kind === "base") {
      if (!table || !effColumn) return null;
      return { id, name: name || "（未命名）", format, kind: "base", table, column: effColumn, agg, conditions: conds };
    }
    return { id, name: name || "（未命名）", format, kind: "derived", expr };
  }, [kind, table, effColumn, agg, conds, expr, name, format, editing?.id]);

  const validation = useMemo(() => {
    const errors: string[] = [];
    const trimmed = name.trim();
    if (!trimmed) errors.push("請輸入度量名稱。");
    else if (/[\[\]]/.test(trimmed)) errors.push("度量名稱唔可以包含 [ 或 ]。");
    else if (measures.some((m) => m.id !== editing?.id && m.name.trim().toLowerCase() === trimmed.toLowerCase()))
      errors.push("已經有同名度量，請改名。");
    let sqlPreview = "";
    if (draft) {
      if (kind === "derived") {
        const p = parseExpr(expr);
        if (!p.ok) errors.push(`公式有誤：${p.error}`);
        else {
          for (const r of collectRefs(p.ast)) {
            const t = findMeasure(model, r);
            if (!t) errors.push(`搵唔到度量 [${r}]。`);
            else if (t.id === editing?.id) errors.push("衍生度量唔可以引用自己。");
          }
        }
      }
      if (errors.length === 0) {
        try {
          const m = { ...model, measures: editing ? model.measures.map((x) => (x.id === editing.id ? draft : x)) : [...model.measures, draft] };
          sqlPreview = measureSql(m, draft, []);
        } catch (e) {
          errors.push(e instanceof Error ? e.message : String(e));
        }
      }
    } else if (kind === "base") errors.push("請揀表同欄位。");
    return { errors, sqlPreview };
  }, [draft, kind, expr, name, measures, editing, model]);

  const insert = (s: string) => setExpr((e) => (e && !/\s$/.test(e) ? e + " " : e) + s + " ");

  const save = () => {
    if (!draft || validation.errors.length) return;
    const final: Measure = { ...draft, id: editing?.id ?? uid("m"), name: name.trim() };
    saveMeasure(final);
    notify("success", `已儲存度量「${final.name}」。可以喺任何報表嘅 Values 入面重用。`);
    onClose();
  };

  return (
    <Modal title={editing ? `編輯度量：${editing.name}` : "新增度量"} onClose={onClose} width="max-w-2xl">
      <div className="space-y-3">
        <Banner level="info">
          <b>支援範圍：</b>「基本度量」＝ 聚合（Sum／Count／Average／Min／Max／Distinct Count）＋ 可選嘅固定篩選條件；「衍生度量」＝ 用 [度量名稱] 加減乘除（例如 <code>([總收入] - [總成本]) / [總收入]</code>）。
          唔支援完整 DAX（例如 CALCULATE、時間智能、迭代函數）。所有度量都會翻譯成 DuckDB SQL 執行。
        </Banner>

        <div className="grid gap-3 sm:grid-cols-3">
          <label className="sm:col-span-2 space-y-1">
            <div className="text-xs text-slate-400">度量名稱（中英文皆可）</div>
            <input className={sel} value={name} onChange={(e) => setName(e.target.value)} placeholder="例如：總收入、毛利率" />
          </label>
          <label className="space-y-1">
            <div className="text-xs text-slate-400">顯示格式</div>
            <select className={sel} value={format} onChange={(e) => setFormat(e.target.value as NumFormat)}>
              <option value="number">數字（1,234）</option>
              <option value="decimal">兩位小數（1,234.56）</option>
              <option value="percent">百分比（12.3%）</option>
            </select>
          </label>
        </div>

        <div className="flex gap-2">
          {(["base", "derived"] as const).map((k) => (
            <button
              key={k}
              disabled={!!editing}
              onClick={() => setKind(k)}
              className={`rounded-md border px-3 py-1.5 text-sm ${kind === k ? "border-indigo-400 bg-indigo-500/20 text-white" : "border-slate-600 text-slate-300"} disabled:opacity-60`}
            >
              {k === "base" ? "基本度量（聚合）" : "衍生度量（四則運算）"}
            </button>
          ))}
        </div>

        {kind === "base" ? (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="space-y-1">
                <div className="text-xs text-slate-400">事實表</div>
                <select className={sel} value={table} onChange={(e) => setTable(e.target.value)}>
                  {factNames.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <div className="text-xs text-slate-400">聚合方式</div>
                <select className={sel} value={agg} onChange={(e) => setAgg(e.target.value as Agg)}>
                  {(Object.keys(AGG_LABEL) as Agg[]).map((a) => (
                    <option key={a} value={a}>
                      {AGG_LABEL[a]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <div className="text-xs text-slate-400">基礎欄位{needNumber ? "（數字）" : ""}</div>
                <select className={sel} value={effColumn} onChange={(e) => setColumn(e.target.value)}>
                  {colChoices.map((c) => (
                    <option key={c.name}>{c.name}</option>
                  ))}
                </select>
              </label>
            </div>
            {needNumber && colChoices.length === 0 && <Banner level="warn">「{table}」冇數字欄位，請揀其他事實表，或者改用「計數」。</Banner>}

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="text-sm font-medium text-slate-200">固定篩選條件（可選，全部要同時符合）</div>
                <Btn onClick={() => setConds((c) => [...c, { table: tables.find((t) => t.name !== "")?.name ?? "", column: "", op: "=", value: "" }])} disabled={tables.length === 0}>
                  ＋ 加條件
                </Btn>
              </div>
              {conds.length === 0 && <div className="text-xs text-slate-500">例如：「只計 產品.類別 = 電子產品」。</div>}
              {conds.map((c, i) => {
                const ct = tables.find((t) => t.name === c.table);
                const upd = (p: Partial<MeasureCondition>) => setConds((cs) => cs.map((x, j) => (j === i ? { ...x, ...p } : x)));
                return (
                  <div key={i} className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_1fr_1fr_1fr_auto]">
                    <select className={sel} value={c.table} onChange={(e) => upd({ table: e.target.value, column: "" })}>
                      {tables.map((t) => (
                        <option key={t.name}>{t.name}</option>
                      ))}
                    </select>
                    <select className={sel} value={c.column} onChange={(e) => upd({ column: e.target.value })}>
                      <option value="">欄位…</option>
                      {ct?.columns.map((x) => (
                        <option key={x.name}>{x.name}</option>
                      ))}
                    </select>
                    <select className={sel} value={c.op} onChange={(e) => upd({ op: e.target.value as CondOp })}>
                      {OPS.map((o) => (
                        <option key={o.v} value={o.v}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                    <input className={sel} value={c.value} onChange={(e) => upd({ value: e.target.value })} placeholder="值" />
                    <Btn variant="ghost" onClick={() => setConds((cs) => cs.filter((_, j) => j !== i))}>
                      ✕
                    </Btn>
                  </div>
                );
              })}
              {conds.some((c) => !c.column) && <Banner level="warn">請為每個條件揀欄位。</Banner>}
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="text-xs text-slate-400">公式（用 [度量名稱]、數字、+ − × ÷、括號）</div>
            <textarea
              className={`${sel} h-20 font-mono`}
              value={expr}
              onChange={(e) => setExpr(e.target.value)}
              placeholder="([總收入] - [總成本]) / [總收入]"
            />
            <div className="flex flex-wrap gap-1.5">
              {measures
                .filter((m) => m.id !== editing?.id)
                .map((m) => (
                  <button key={m.id} onClick={() => insert(`[${m.name}]`)} className="rounded border border-slate-600 bg-slate-900 px-2 py-0.5 text-xs text-slate-200 hover:bg-slate-700">
                    [{m.name}]
                  </button>
                ))}
              {["+", "-", "*", "/", "(", ")"].map((o) => (
                <button key={o} onClick={() => insert(o)} className="rounded border border-slate-600 bg-slate-800 px-2 py-0.5 text-xs text-indigo-200 hover:bg-slate-700">
                  {o}
                </button>
              ))}
            </div>
            {measures.filter((m) => m.id !== editing?.id).length === 0 && <div className="text-xs text-amber-300">未有可引用嘅度量，請先建立基本度量。</div>}
            <div className="text-xs text-slate-500">除以 0 會得出空白（唔會報錯）。</div>
          </div>
        )}

        {validation.errors.map((e, i) => (
          <Banner key={i} level="error">
            {e}
          </Banner>
        ))}
        {validation.sqlPreview && (
          <details className="rounded-lg border border-slate-700 bg-slate-900/60 p-2 text-xs text-slate-300">
            <summary className="cursor-pointer text-slate-400">查看翻譯後嘅 DuckDB SQL</summary>
            <pre className="mt-2 whitespace-pre-wrap break-all font-mono">{validation.sqlPreview}</pre>
          </details>
        )}
        <div className="flex justify-end gap-2">
          <Btn onClick={onClose}>取消</Btn>
          <Btn variant="primary" onClick={save} disabled={validation.errors.length > 0}>
            儲存度量
          </Btn>
        </div>
      </div>
    </Modal>
  );
}
