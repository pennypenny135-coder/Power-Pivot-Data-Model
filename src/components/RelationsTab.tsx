"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { analyzeRelationship, type ColRef, type RelAnalysis } from "@/lib/rel-check";
import { useStudio } from "@/lib/store";
import { MAX_RELATIONSHIPS } from "@/lib/types";
import { Banner, Btn, Modal, Spinner, TypeIcon } from "./ui";

const CARD_W = 250;

interface Line {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  dir1: 1 | -1;
  dir2: 1 | -1;
}

export default function RelationsTab() {
  const {
    tables,
    relationships,
    layout,
    setLayout,
    suggestions,
    suggestLoading,
    acceptSuggestion,
    rejectSuggestion,
    removeRelationship,
    addRelationship,
    notify,
    setTab,
  } = useStudio();

  const innerRef = useRef<HTMLDivElement>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [tick, setTick] = useState(0);
  const [selectedRel, setSelectedRel] = useState<string | null>(null);
  const [dragSrc, setDragSrc] = useState<ColRef | null>(null);
  const [overKey, setOverKey] = useState<string | null>(null);
  const [pair, setPair] = useState<{ a: ColRef; b: ColRef } | null>(null);

  // 手動建立（手機／無法拖放時用）
  const [mA, setMA] = useState({ table: "", column: "" });
  const [mB, setMB] = useState({ table: "", column: "" });

  // 量度 DOM 計算連線座標
  useLayoutEffect(() => {
    const inner = innerRef.current;
    if (!inner) return;
    const base = inner.getBoundingClientRect();
    const next: Line[] = [];
    for (const r of relationships) {
      const fm = inner.querySelector<HTMLElement>(`[data-field="${CSS.escape(r.manyTable + "::" + r.manyColumn)}"]`);
      const fo = inner.querySelector<HTMLElement>(`[data-field="${CSS.escape(r.oneTable + "::" + r.oneColumn)}"]`);
      const cm = inner.querySelector<HTMLElement>(`[data-card="${CSS.escape(r.manyTable)}"]`);
      const co = inner.querySelector<HTMLElement>(`[data-card="${CSS.escape(r.oneTable)}"]`);
      const bm = inner.querySelector<HTMLElement>(`[data-body="${CSS.escape(r.manyTable)}"]`);
      const bo = inner.querySelector<HTMLElement>(`[data-body="${CSS.escape(r.oneTable)}"]`);
      if (!fm || !fo || !cm || !co || !bm || !bo) continue;
      const rcm = cm.getBoundingClientRect();
      const rco = co.getBoundingClientRect();
      const clampY = (f: HTMLElement, body: HTMLElement) => {
        const fr = f.getBoundingClientRect();
        const br = body.getBoundingClientRect();
        const y = fr.top + fr.height / 2;
        return Math.min(Math.max(y, br.top + 6), br.bottom - 6) - base.top;
      };
      const manyLeftOfOne = rcm.left + rcm.width / 2 < rco.left + rco.width / 2;
      next.push({
        id: r.id,
        x1: (manyLeftOfOne ? rcm.right : rcm.left) - base.left,
        y1: clampY(fm, bm),
        dir1: manyLeftOfOne ? 1 : -1,
        x2: (manyLeftOfOne ? rco.left : rco.right) - base.left,
        y2: clampY(fo, bo),
        dir2: manyLeftOfOne ? -1 : 1,
      });
    }
    setLines((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
  });

  useEffect(() => {
    const on = () => setTick((t) => t + 1);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  void tick;

  const canvasW = Math.max(900, ...tables.map((t) => (layout[t.name]?.x ?? 0) + CARD_W + 60));
  const canvasH = Math.max(520, ...tables.map((t) => (layout[t.name]?.y ?? 0) + 380));

  const startCardDrag = (name: string, e: React.PointerEvent) => {
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const start = layout[name] ?? { x: 20, y: 20 };
    const sx = e.clientX;
    const sy = e.clientY;
    const move = (ev: PointerEvent) =>
      setLayout(name, { x: Math.max(0, start.x + ev.clientX - sx), y: Math.max(0, start.y + ev.clientY - sy) });
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  };

  const involved = (t: string, c: string) => {
    for (const r of relationships) {
      if (r.manyTable === t && r.manyColumn === c) return "many";
      if (r.oneTable === t && r.oneColumn === c) return "one";
    }
    return null;
  };

  const selected = relationships.find((r) => r.id === selectedRel);
  const selLine = lines.find((l) => l.id === selectedRel);

  if (tables.length === 0) {
    return (
      <div className="rounded-xl border border-slate-700 bg-slate-800/30 p-10 text-center text-slate-400">
        請先喺「① 資料」上載檔案或者載入示範資料。
        <div className="mt-3">
          <Btn onClick={() => setTab("data")}>去上載資料</Btn>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <Banner level="info">
        <b>點樣建立關係？</b> 將一張表嘅欄位（例如「銷售明細.產品編號」）<b>拖到</b>另一張表嘅對應欄位（例如「產品.產品編號」）。系統會自動檢查「一對多」：其中一邊（維度表，「一」端）必須係唯一值；篩選方向固定由「一」端流向「多」端。
        拖放唔順手？可以用下面「手動新增」。
      </Banner>

      {(suggestLoading || suggestions.length > 0) && (
        <div className="space-y-2 rounded-xl border border-indigo-500/30 bg-indigo-500/5 p-4">
          <div className="flex items-center gap-2 font-semibold text-white">
            💡 建議關係（根據同名欄位自動偵測）
            {suggestLoading && <Spinner />}
          </div>
          {suggestions.map((s) => (
            <div key={s.key} className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-700 bg-slate-800/60 px-3 py-2 text-sm">
              <span className="text-slate-100">
                <b>{s.many.table}</b>.{s.many.column} <span className="text-slate-400">（多）</span> → <b>{s.one.table}</b>.{s.one.column} <span className="text-slate-400">（一）</span>
              </span>
              <span className={`text-xs ${s.matchRate >= 0.999 ? "text-emerald-300" : "text-amber-300"}`}>配對率 {(s.matchRate * 100).toFixed(1)}%</span>
              <div className="ml-auto flex gap-2">
                <Btn variant="primary" onClick={() => acceptSuggestion(s)} disabled={relationships.length >= MAX_RELATIONSHIPS}>
                  接受
                </Btn>
                <Btn onClick={() => rejectSuggestion(s)}>拒絕</Btn>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="overflow-auto rounded-xl border border-slate-700 bg-[radial-gradient(circle,#334155_1px,transparent_1px)] [background-size:20px_20px] bg-slate-900" style={{ height: 560 }}>
        <div ref={innerRef} className="relative" style={{ width: canvasW, height: canvasH }} onClick={() => setSelectedRel(null)}>
          <svg className="pointer-events-none absolute inset-0" width={canvasW} height={canvasH}>
            {lines.map((l) => {
              const dx = Math.max(40, Math.abs(l.x2 - l.x1) / 2);
              const d = `M ${l.x1} ${l.y1} C ${l.x1 + l.dir1 * dx} ${l.y1}, ${l.x2 + l.dir2 * dx} ${l.y2}, ${l.x2} ${l.y2}`;
              const sel = l.id === selectedRel;
              return (
                <g key={l.id}>
                  <path d={d} fill="none" stroke={sel ? "#f43f5e" : "#818cf8"} strokeWidth={sel ? 3 : 2} />
                  <path
                    d={d}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={16}
                    style={{ pointerEvents: "stroke", cursor: "pointer" }}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedRel(l.id);
                    }}
                  />
                  <text x={l.x1 + l.dir1 * 12} y={l.y1 - 6} fill="#c7d2fe" fontSize="12" fontWeight="700" textAnchor="middle">
                    ∗
                  </text>
                  <text x={l.x2 + l.dir2 * 12} y={l.y2 - 6} fill="#c7d2fe" fontSize="12" fontWeight="700" textAnchor="middle">
                    1
                  </text>
                </g>
              );
            })}
          </svg>
          {selected && selLine && (
            <button
              className="absolute z-20 -translate-x-1/2 -translate-y-1/2 rounded-full border border-rose-400 bg-rose-600 px-3 py-1 text-xs font-semibold text-white shadow-lg hover:bg-rose-500"
              style={{ left: (selLine.x1 + selLine.x2) / 2, top: (selLine.y1 + selLine.y2) / 2 }}
              onClick={(e) => {
                e.stopPropagation();
                removeRelationship(selected.id);
                setSelectedRel(null);
              }}
            >
              🗑 刪除關係
            </button>
          )}

          {tables.map((t) => {
            const pos = layout[t.name] ?? { x: 20, y: 20 };
            return (
              <div
                key={t.name}
                data-card={t.name}
                className="absolute z-10 rounded-xl border border-slate-600 bg-slate-800 shadow-xl"
                style={{ left: pos.x, top: pos.y, width: CARD_W }}
                onClick={(e) => e.stopPropagation()}
              >
                <div
                  className="flex cursor-grab touch-none items-center gap-2 rounded-t-xl bg-indigo-600/80 px-3 py-2 active:cursor-grabbing"
                  onPointerDown={(e) => startCardDrag(t.name, e)}
                  title="拖曳移動卡片"
                >
                  <span>▦</span>
                  <span className="truncate text-sm font-semibold text-white">{t.name}</span>
                  <span className="ml-auto text-[11px] text-indigo-100">{t.rowCount.toLocaleString()} 行</span>
                </div>
                <div data-body={t.name} className="max-h-[280px] overflow-y-auto py-1" onScroll={() => setTick((x) => x + 1)}>
                  {t.columns.map((c) => {
                    const key = `${t.name}::${c.name}`;
                    const role = involved(t.name, c.name);
                    const canDrop = dragSrc && dragSrc.table !== t.name;
                    return (
                      <div
                        key={c.name}
                        data-field={key}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData("text/plain", key);
                          e.dataTransfer.effectAllowed = "link";
                          setDragSrc({ table: t.name, column: c.name });
                        }}
                        onDragEnd={() => {
                          setDragSrc(null);
                          setOverKey(null);
                        }}
                        onDragOver={(e) => {
                          if (canDrop) {
                            e.preventDefault();
                            setOverKey(key);
                          }
                        }}
                        onDragLeave={() => setOverKey((k) => (k === key ? null : k))}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (dragSrc && dragSrc.table !== t.name) setPair({ a: dragSrc, b: { table: t.name, column: c.name } });
                          setDragSrc(null);
                          setOverKey(null);
                        }}
                        className={`mx-1 flex h-7 cursor-grab items-center gap-2 rounded px-2 text-sm text-slate-200 hover:bg-slate-700 ${
                          overKey === key ? "bg-emerald-500/30 ring-1 ring-emerald-400" : ""
                        } ${role ? "bg-indigo-500/10" : ""}`}
                      >
                        <TypeIcon type={c.type} />
                        <span className="truncate">{c.name}</span>
                        {role && (
                          <span className="ml-auto rounded bg-indigo-500/30 px-1.5 text-[10px] font-bold text-indigo-200">{role === "one" ? "1" : "∗"}</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-700 bg-slate-800/40 p-4">
          <h3 className="mb-2 font-semibold text-white">
            已建立嘅關係 <span className="text-sm font-normal text-slate-400">（{relationships.length}/{MAX_RELATIONSHIPS}）</span>
          </h3>
          {relationships.length === 0 && <p className="text-sm text-slate-400">仲未有關係。拖曳欄位，或者接受上面嘅建議。</p>}
          <ul className="space-y-1.5">
            {relationships.map((r) => (
              <li
                key={r.id}
                className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm ${selectedRel === r.id ? "border-rose-400 bg-rose-500/10" : "border-slate-700 bg-slate-900/40"}`}
                onClick={() => setSelectedRel(r.id)}
              >
                <span className="text-slate-100">
                  <b>{r.oneTable}</b>.{r.oneColumn} <span className="text-slate-400">(1)</span> ⟶ <b>{r.manyTable}</b>.{r.manyColumn} <span className="text-slate-400">(∗)</span>
                </span>
                <button className="ml-auto rounded px-2 py-0.5 text-rose-300 hover:bg-rose-500/20" onClick={() => removeRelationship(r.id)}>
                  刪除
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-slate-400">篩選方向：「一」端（維度表）→「多」端（事實表）。例如揀咗「產品.類別」，只會影響「銷售明細」嘅數字，唔會反過嚟。</p>
        </div>

        <div className="rounded-xl border border-slate-700 bg-slate-800/40 p-4">
          <h3 className="mb-2 font-semibold text-white">手動新增關係</h3>
          <div className="grid gap-2 sm:grid-cols-2">
            {[
              { v: mA, set: setMA, label: "欄位 A" },
              { v: mB, set: setMB, label: "欄位 B" },
            ].map(({ v, set, label }) => (
              <div key={label} className="space-y-1">
                <div className="text-xs text-slate-400">{label}</div>
                <select
                  className="w-full rounded-md border border-slate-600 bg-slate-900 px-2 py-1.5 text-sm text-slate-100"
                  value={v.table}
                  onChange={(e) => set({ table: e.target.value, column: "" })}
                >
                  <option value="">揀表…</option>
                  {tables.map((t) => (
                    <option key={t.name}>{t.name}</option>
                  ))}
                </select>
                <select
                  className="w-full rounded-md border border-slate-600 bg-slate-900 px-2 py-1.5 text-sm text-slate-100"
                  value={v.column}
                  onChange={(e) => set({ ...v, column: e.target.value })}
                  disabled={!v.table}
                >
                  <option value="">揀欄位…</option>
                  {tables
                    .find((t) => t.name === v.table)
                    ?.columns.map((c) => (
                      <option key={c.name}>{c.name}</option>
                    ))}
                </select>
              </div>
            ))}
          </div>
          <div className="mt-3">
            <Btn variant="primary" disabled={!mA.column || !mB.column} onClick={() => setPair({ a: mA, b: mB })}>
              檢查並建立
            </Btn>
          </div>
        </div>
      </div>

      {pair && (
        <RelationDialog
          pair={pair}
          onClose={() => setPair(null)}
          onCreate={(many, one) => {
            addRelationship({ manyTable: many.table, manyColumn: many.column, oneTable: one.table, oneColumn: one.column });
            notify("success", `已建立關係：${many.table}.${many.column} → ${one.table}.${one.column}`);
            setPair(null);
          }}
        />
      )}
    </div>
  );
}

function RelationDialog({
  pair,
  onClose,
  onCreate,
}: {
  pair: { a: ColRef; b: ColRef };
  onClose: () => void;
  onCreate: (many: ColRef, one: ColRef) => void;
}) {
  const { tables, relationships } = useStudio();
  const [analysis, setAnalysis] = useState<RelAnalysis | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [idx, setIdx] = useState(0);

  useEffect(() => {
    let cancelled = false;
    analyzeRelationship(tables, relationships, pair.a, pair.b)
      .then((r) => !cancelled && setAnalysis(r))
      .catch((e: Error) => !cancelled && setErr(e.message));
    return () => {
      cancelled = true;
    };
  }, [pair, tables, relationships]);

  const opt = analysis?.options[idx];
  const stat = (name: string, s: { total: number; nonNull: number; distinct: number; unique: boolean }) => (
    <div className="rounded-lg border border-slate-700 bg-slate-900/50 p-3 text-sm">
      <div className="font-semibold text-slate-100">{name}</div>
      <div className="mt-1 text-slate-300">
        {s.total.toLocaleString()} 行 · {s.distinct.toLocaleString()} 個相異值
      </div>
      <div className={s.unique ? "text-emerald-300" : "text-amber-300"}>{s.unique ? "✓ 每個值只出現一次（可作「一」端）" : `✗ 有 ${(s.nonNull - s.distinct).toLocaleString()} 個重複值（只可作「多」端）`}</div>
    </div>
  );

  return (
    <Modal title="新增關係：檢查結果" onClose={onClose} width="max-w-2xl">
      {!analysis && !err && (
        <div className="flex items-center gap-2 text-slate-300">
          <Spinner /> 正在檢查唯一性、類型同配對率…
        </div>
      )}
      {err && <Banner level="error">檢查失敗：{err}</Banner>}
      {analysis && (
        <div className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-2">
            {stat(`${analysis.a.table}.${analysis.a.column}`, analysis.a.stats)}
            {stat(`${analysis.b.table}.${analysis.b.column}`, analysis.b.stats)}
          </div>
          {analysis.blocked && <Banner level="error">{analysis.blocked}</Banner>}
          {!analysis.blocked && analysis.options.length > 1 && (
            <div className="flex flex-wrap items-center gap-2 text-sm text-slate-300">
              兩邊都係唯一值（一對一）。請揀「一」端（維度表）：
              {analysis.options.map((o, i) => (
                <button
                  key={i}
                  onClick={() => setIdx(i)}
                  className={`rounded-md border px-2 py-1 ${idx === i ? "border-indigo-400 bg-indigo-500/20 text-white" : "border-slate-600 text-slate-300"}`}
                >
                  「一」＝ {o.one.table}
                </button>
              ))}
            </div>
          )}
          {!analysis.blocked && opt && (
            <>
              <div className="rounded-lg border border-indigo-500/40 bg-indigo-500/10 p-3 text-sm text-slate-100">
                將建立 <b>一對多</b> 關係：
                <div className="mt-1">
                  <b>{opt.one.table}</b>.{opt.one.column} <span className="text-slate-300">（一 · 維度）</span> ⟶ <b>{opt.many.table}</b>.{opt.many.column} <span className="text-slate-300">（多 · 事實）</span>
                </div>
                <div className={`mt-1 text-xs ${opt.matchRate >= 0.999 ? "text-emerald-300" : "text-amber-300"}`}>
                  配對率：{(opt.matchRate * 100).toFixed(1)}%（{opt.matched.toLocaleString()} / {opt.keyed.toLocaleString()} 行）
                </div>
              </div>
              {opt.blocked && <Banner level="error">{opt.blocked}</Banner>}
              {!opt.blocked && opt.matchRate < 1 && (
                <Banner level="warn">
                  有 {(opt.keyed - opt.matched).toLocaleString()} 行喺「{opt.one.table}」搵唔到對應值，報表入面會顯示為「(空白)」。如唔係預期，請檢查資料（空格、前導零、拼寫）。
                </Banner>
              )}
            </>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <Btn onClick={onClose}>取消</Btn>
            <Btn variant="primary" disabled={!!analysis.blocked || !opt || !!opt.blocked} onClick={() => opt && onCreate(opt.many, opt.one)}>
              確認建立
            </Btn>
          </div>
        </div>
      )}
    </Modal>
  );
}
