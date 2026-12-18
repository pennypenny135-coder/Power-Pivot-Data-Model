"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { downloadBuffer, getEngine } from "@/lib/engine-client";
import { ReportError, aggAllowed, isFilterActive } from "@/lib/sql";
import { runDetail, runReport, type ReportResult } from "@/lib/report-runner";
import type { QueryResult } from "@/lib/protocol";
import { useStudio } from "@/lib/store";
import {
  AGG_SHORT,
  GRAIN_LABEL,
  uid,
  type Agg,
  type ChartType,
  type ColType,
  type FieldRef,
  type FilterSpec,
  type Grain,
  type Measure,
  type ValueSpec,
} from "@/lib/types";
import { q, ref } from "@/lib/sql";
import ChartPanel, { type ChartApi } from "./ChartPanel";
import MeasureBuilder from "./MeasureBuilder";
import { Banner, Btn, Modal, Spinner, TypeIcon, formatValue } from "./ui";
import VirtualTable from "./VirtualTable";

type Payload = { k: "field"; table: string; column: string; type: ColType } | { k: "measure"; id: string };
type Zone = "rows" | "columns" | "values" | "filters";

const ZONE_META: Record<Zone, { title: string; hint: string; icon: string }> = {
  rows: { title: "Rows 列", hint: "拖欄位到呢度作分組（列）", icon: "☰" },
  columns: { title: "Columns 欄", hint: "拖欄位到呢度作橫向展開", icon: "⫼" },
  values: { title: "Values 值", hint: "拖數字欄位或度量到呢度計算", icon: "Σ" },
  filters: { title: "Filters 篩選", hint: "拖欄位到呢度過濾資料", icon: "⛛" },
};

export default function ReportTab() {
  const {
    tables,
    relationships,
    measures,
    model,
    reports,
    activeReport: report,
    updateReport,
    addReport,
    duplicateReport,
    deleteReport,
    setActiveReport,
    deleteMeasure,
    notify,
    dataVersion,
    setTab,
  } = useStudio();

  const [measureEditor, setMeasureEditor] = useState<{ m: Measure | null } | null>(null);
  const [filterEditor, setFilterEditor] = useState<string | null>(null);
  const [dragPayload, setDragPayload] = useState<Payload | null>(null);
  const [overZone, setOverZone] = useState<Zone | null>(null);
  const [state, setState] = useState<{ status: "idle" | "loading" | "ready" | "error"; result?: ReportResult; error?: string; errKind?: string }>({ status: "idle" });
  const [drill, setDrill] = useState<{ rowVals: string[] | null; combo: string[] | null; title: string } | null>(null);
  const [exporting, setExporting] = useState<string | null>(null);
  const chartApi = useRef<ChartApi | null>(null);
  const reqId = useRef(0);

  const runKey = useMemo(
    () =>
      JSON.stringify([
        report.id,
        report.rows,
        report.columns,
        report.values,
        report.filters,
        report.sort,
        relationships,
        measures,
        tables.map((t) => [t.name, t.rowCount, t.columns]),
        dataVersion,
      ]),
    [report, relationships, measures, tables, dataVersion],
  );

  useEffect(() => {
    setDrill(null);
    const id = ++reqId.current;
    const hasAny = report.values.length > 0;
    if (!hasAny || tables.length === 0) {
      setState({ status: "idle" });
      return;
    }
    setState((s) => ({ status: "loading", result: s.result }));
    const timer = setTimeout(() => {
      runReport(model, report)
        .then((result) => id === reqId.current && setState({ status: "ready", result }))
        .catch((e: Error) => {
          if (id !== reqId.current) return;
          setState({ status: "error", error: e.message, errKind: e instanceof ReportError ? e.kind : "sql" });
        });
    }, 120);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runKey]);

  // ---------- 拖放 ----------
  const onDropZone = (zone: Zone, p: Payload) => {
    if (p.k === "measure") {
      if (zone !== "values") {
        notify("warn", "度量只可以放入「Values」。");
        return;
      }
      updateReport((r) => ({ ...r, values: [...r.values, { id: uid("v"), kind: "measure", measureId: p.id }] }));
      return;
    }
    const field: FieldRef = { table: p.table, column: p.column, ...(p.type === "date" ? { grain: "month" as Grain } : {}) };
    if (zone === "rows" || zone === "columns") {
      updateReport((r) => {
        const all = [...r.rows, ...r.columns];
        if (all.some((f) => f.table === field.table && f.column === field.column)) {
          notify("info", "呢個欄位已經喺 Rows／Columns 入面。");
          return r;
        }
        return { ...r, [zone]: [...r[zone], field], sort: undefined };
      });
    } else if (zone === "values") {
      const agg: Agg = p.type === "number" ? "sum" : "count";
      updateReport((r) => ({ ...r, values: [...r.values, { id: uid("v"), kind: "field", table: p.table, column: p.column, agg }] }));
    } else {
      const id = uid("f");
      const f: FilterSpec = { id, table: p.table, column: p.column, mode: p.type === "text" ? "in" : "range", values: [] };
      updateReport((r) => ({ ...r, filters: [...r.filters, f] }));
      setFilterEditor(id);
    }
  };

  const addVia = (zone: Zone, p: Payload) => onDropZone(zone, p);

  // ---------- 匯出 ----------
  const doExport = async (format: "xlsx" | "csv" | "png") => {
    if (state.status !== "ready" || !state.result) return;
    if (format === "png") {
      const url = chartApi.current?.png();
      if (!url) {
        notify("warn", "PNG 匯出需要先揀圖表類型（Bar／Line／Pie）。");
        return;
      }
      const a = document.createElement("a");
      a.href = url;
      a.download = `${report.name}.png`;
      a.click();
      return;
    }
    try {
      setExporting(format);
      const built = state.result.built;
      const buf = await getEngine().call("export", {
        sql: built.exportSql,
        format,
        sheetName: report.name,
        headers: built.columns.map((c) => c.label),
        maxRows: 200000,
      });
      downloadBuffer(
        buf,
        `${report.name}.${format}`,
        format === "xlsx" ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "text/csv;charset=utf-8",
      );
    } catch (e) {
      notify("error", `匯出失敗：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setExporting(null);
    }
  };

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

  const result = state.result;
  const sortInfo = report.sort ?? null;

  return (
    <div className="grid gap-4 lg:grid-cols-[270px_1fr]">
      <FieldList
        onDragStart={setDragPayload}
        onDragEnd={() => {
          setDragPayload(null);
          setOverZone(null);
        }}
        onAdd={addVia}
        onNewMeasure={() => setMeasureEditor({ m: null })}
        onEditMeasure={(m) => setMeasureEditor({ m })}
        onDeleteMeasure={(m) => {
          if (window.confirm(`刪除度量「${m.name}」？所有報表入面用到佢嘅位置都會移除。`)) deleteMeasure(m.id);
        }}
      />

      <div className="min-w-0 space-y-4">
        {/* 報表分頁 */}
        <div className="flex flex-wrap items-center gap-1.5">
          {reports.map((r) => (
            <button
              key={r.id}
              onClick={() => setActiveReport(r.id)}
              className={`rounded-lg border px-3 py-1.5 text-sm ${r.id === report.id ? "border-indigo-400 bg-indigo-500/20 text-white" : "border-slate-600 bg-slate-800 text-slate-300 hover:bg-slate-700"}`}
            >
              {r.name}
            </button>
          ))}
          <Btn variant="ghost" onClick={addReport} title="新增報表">
            ＋ 新報表
          </Btn>
          <div className="ml-auto flex items-center gap-2">
            <input
              className="w-40 rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-sm text-slate-100"
              value={report.name}
              onChange={(e) => updateReport((r) => ({ ...r, name: e.target.value }))}
              aria-label="報表名稱"
            />
            <Btn onClick={duplicateReport}>複製</Btn>
            <Btn
              variant="danger"
              onClick={() => {
                if (window.confirm(`刪除報表「${report.name}」？`)) deleteReport(report.id);
              }}
            >
              刪除
            </Btn>
          </div>
        </div>

        {/* 拖放區 */}
        <div className="grid gap-3 sm:grid-cols-2">
          {(["rows", "columns", "values", "filters"] as Zone[]).map((z) => (
            <div
              key={z}
              onDragOver={(e) => {
                if (dragPayload) {
                  e.preventDefault();
                  setOverZone(z);
                }
              }}
              onDragLeave={() => setOverZone((o) => (o === z ? null : o))}
              onDrop={(e) => {
                e.preventDefault();
                if (dragPayload) onDropZone(z, dragPayload);
                setDragPayload(null);
                setOverZone(null);
              }}
              className={`min-h-[84px] rounded-xl border-2 border-dashed p-3 transition ${
                overZone === z ? "border-emerald-400 bg-emerald-500/10" : dragPayload ? "border-indigo-400/60 bg-indigo-500/5" : "border-slate-600 bg-slate-800/40"
              }`}
            >
              <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-200">
                <span className="text-indigo-300">{ZONE_META[z].icon}</span> {ZONE_META[z].title}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {z === "rows" || z === "columns"
                  ? report[z].map((f, i) => (
                      <Chip key={`${f.table}.${f.column}`} onRemove={() => updateReport((r) => ({ ...r, [z]: r[z].filter((_, j) => j !== i), sort: undefined }))}>
                        <span className="text-slate-400">{f.table}.</span>
                        {f.column}
                        {f.grain && (
                          <select
                            className="ml-1 rounded border border-slate-600 bg-slate-900 px-1 text-xs"
                            value={f.grain}
                            onChange={(e) =>
                              updateReport((r) => ({ ...r, [z]: r[z].map((x, j) => (j === i ? { ...x, grain: e.target.value as Grain } : x)), sort: undefined }))
                            }
                            title="日期分組粒度"
                          >
                            {(Object.keys(GRAIN_LABEL) as Grain[]).map((g) => (
                              <option key={g} value={g}>
                                按{GRAIN_LABEL[g]}
                              </option>
                            ))}
                          </select>
                        )}
                      </Chip>
                    ))
                  : z === "values"
                    ? report.values.map((v, i) => (
                        <ValueChip
                          key={v.id}
                          v={v}
                          onRemove={() => updateReport((r) => ({ ...r, values: r.values.filter((_, j) => j !== i), sort: undefined }))}
                          onAgg={(agg) => updateReport((r) => ({ ...r, values: r.values.map((x, j) => (j === i ? { ...x, agg } : x)), sort: undefined }))}
                        />
                      ))
                    : report.filters.map((f) => (
                        <Chip key={f.id} onRemove={() => updateReport((r) => ({ ...r, filters: r.filters.filter((x) => x.id !== f.id) }))} onClick={() => setFilterEditor(f.id)} active={isFilterActive(f)}>
                          <span className="text-slate-400">{f.table}.</span>
                          {f.column}
                          <span className="ml-1 text-xs text-indigo-300">
                            {f.mode === "in" ? (f.values.length ? `${f.values.length} 項` : "全部") : f.min || f.max ? `${f.min || "…"} ~ ${f.max || "…"}` : "全部"}
                          </span>
                        </Chip>
                      ))}
                {report[z].length === 0 && <span className="text-xs text-slate-500">{ZONE_META[z].hint}</span>}
              </div>
            </div>
          ))}
        </div>

        {/* 工具列 */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex overflow-hidden rounded-md border border-slate-600">
            {(["bar", "line", "pie", "table"] as ChartType[]).map((c) => (
              <button
                key={c}
                onClick={() => updateReport((r) => ({ ...r, chart: c }))}
                className={`px-3 py-1.5 text-sm ${report.chart === c ? "bg-indigo-500 text-white" : "bg-slate-800 text-slate-300 hover:bg-slate-700"}`}
              >
                {{ bar: "📊 長條", line: "📈 折線", pie: "🥧 圓餅", table: "▦ 只睇表格" }[c]}
              </button>
            ))}
          </div>
          {state.status === "loading" && (
            <span className="flex items-center gap-1.5 text-sm text-slate-300">
              <Spinner /> 計算中…
            </span>
          )}
          {result && state.status !== "error" && (
            <span className="text-xs text-slate-500">
              {result.main.rows.length.toLocaleString()} 行 · {result.ms}ms · 以「{result.plan.base}」為主表
            </span>
          )}
          <div className="ml-auto flex flex-wrap gap-2">
            <Btn onClick={() => void doExport("xlsx")} disabled={!result || state.status !== "ready" || !!exporting}>
              {exporting === "xlsx" ? <Spinner /> : "⬇"} Excel
            </Btn>
            <Btn onClick={() => void doExport("csv")} disabled={!result || state.status !== "ready" || !!exporting}>
              {exporting === "csv" ? <Spinner /> : "⬇"} CSV
            </Btn>
            <Btn onClick={() => void doExport("png")} disabled={!result || state.status !== "ready" || report.chart === "table"}>
              ⬇ PNG
            </Btn>
          </div>
        </div>

        {/* 結果 */}
        {state.status === "idle" && (
          <div className="rounded-xl border border-slate-700 bg-slate-800/30 p-8 text-center text-slate-400">
            <div className="text-3xl">👈</div>
            <p className="mt-2">由左邊拖一個<b>欄位</b>或<b>度量</b>入「Values」，再拖分組欄位入「Rows」，就會即時出數同圖表。</p>
            <p className="mt-1 text-xs">（唔識拖？撳一下左邊欄位，會出現「＋列／＋欄／＋值／＋篩選」按鈕。）</p>
          </div>
        )}
        {state.status === "error" && (
          <Banner level={state.errKind === "nopath" ? "warn" : "error"}>
            <div className="font-semibold">{state.errKind === "nopath" ? "搵唔到關係路徑" : state.errKind === "incomplete" ? "報表未完成" : "報表計算失敗"}</div>
            <div>{state.error}</div>
            {state.errKind === "nopath" && (
              <div className="mt-2">
                <Btn onClick={() => setTab("relations")}>去「② 關係」建立連接</Btn>
              </div>
            )}
          </Banner>
        )}
        {result && (
          <div className={`space-y-3 ${state.status === "loading" ? "opacity-60" : ""}`}>
            {result.warnings.map((w, i) => (
              <Banner key={`w${i}`} level="warn">
                {w}
              </Banner>
            ))}
            {result.infos.map((w, i) => (
              <Banner key={`i${i}`} level="info">
                {w}
              </Banner>
            ))}

            {report.chart !== "table" && result.main.rows.length > 0 && <ChartPanel result={result} type={report.chart} apiRef={chartApi} />}

            <div>
              <div className="mb-1 flex items-center justify-between text-xs text-slate-400">
                <span>樞紐摘要表（撳欄標題排序；撳任何一行或儲存格睇明細）</span>
                <span>{result.main.rows.length.toLocaleString()} 行</span>
              </div>
              <VirtualTable
                height={Math.min(420, 70 + (result.main.rows.length + 1) * 32)}
                sort={sortInfo}
                onSort={(key) =>
                  updateReport((r) => {
                    if (r.sort?.key !== key) return { ...r, sort: { key, dir: "asc" } };
                    if (r.sort.dir === "asc") return { ...r, sort: { key, dir: "desc" } };
                    return { ...r, sort: undefined };
                  })
                }
                columns={result.built.columns.map((c) => ({
                  key: c.alias,
                  header: c.label,
                  width: c.kind === "row" ? 170 : 150,
                  align: c.kind === "row" ? "left" : "right",
                  sortable: true,
                  format: c.kind === "value" ? (v) => formatValue(v, c.format) : undefined,
                }))}
                rows={result.main.rows}
                footer={
                  result.total
                    ? result.built.columns.map((c, i) => (c.kind === "row" ? null : result.total!.rows[0][i - report.rows.length]))
                    : null
                }
                onCellClick={(ri, ci) => {
                  const row = result.main.rows[ri];
                  const rowCols = result.built.columns.filter((c) => c.kind === "row");
                  const rowVals = rowCols.length ? rowCols.map((c) => String(row[result.built.columns.indexOf(c)])) : null;
                  const col = result.built.columns[ci];
                  setDrill({
                    rowVals,
                    combo: col.kind === "value" && col.combo ? col.combo : null,
                    title: [...(rowVals ?? ["全部"]), ...(col.kind === "value" && col.combo ? col.combo : [])].join(" · "),
                  });
                }}
              />
            </div>

            {drill && (
              <DrillDown
                key={JSON.stringify(drill)}
                drill={drill}
                onClose={() => setDrill(null)}
                load={() => runDetail(model, report, drill.rowVals, drill.combo)}
              />
            )}
          </div>
        )}
        {state.status === "loading" && !result && (
          <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-700 p-10 text-slate-300">
            <Spinner className="h-5 w-5" /> 計算中…
          </div>
        )}
      </div>

      {measureEditor && <MeasureBuilder editing={measureEditor.m} onClose={() => setMeasureEditor(null)} />}
      {filterEditor && report.filters.find((f) => f.id === filterEditor) && (
        <FilterEditor
          filter={report.filters.find((f) => f.id === filterEditor)!}
          onClose={() => setFilterEditor(null)}
          onChange={(f) => updateReport((r) => ({ ...r, filters: r.filters.map((x) => (x.id === f.id ? f : x)) }))}
        />
      )}
    </div>
  );
}

function Chip({ children, onRemove, onClick, active }: { children: React.ReactNode; onRemove: () => void; onClick?: () => void; active?: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-sm text-slate-100 ${active ? "border-indigo-400 bg-indigo-500/20" : "border-slate-600 bg-slate-700/70"} ${onClick ? "cursor-pointer hover:bg-slate-600" : ""}`}
      onClick={onClick}
    >
      {children}
      <button
        className="ml-1 rounded px-1 text-slate-400 hover:bg-rose-500/30 hover:text-white"
        onClick={(e) => {
          e.stopPropagation();
          onRemove();
        }}
        aria-label="移除"
      >
        ✕
      </button>
    </span>
  );
}

function ValueChip({ v, onRemove, onAgg }: { v: ValueSpec; onRemove: () => void; onAgg: (a: Agg) => void }) {
  const { tables, measures } = useStudio();
  if (v.kind === "measure") {
    const m = measures.find((x) => x.id === v.measureId);
    return (
      <Chip onRemove={onRemove} active>
        <span className="text-amber-300">⚡</span> {m?.name ?? "（已刪除）"}
      </Chip>
    );
  }
  const type = tables.find((t) => t.name === v.table)?.columns.find((c) => c.name === v.column)?.type ?? "text";
  return (
    <Chip onRemove={onRemove}>
      <span className="text-slate-400">{v.table}.</span>
      {v.column}
      <select
        className="ml-1 rounded border border-slate-600 bg-slate-900 px-1 text-xs text-indigo-200"
        value={v.agg}
        onChange={(e) => onAgg(e.target.value as Agg)}
        title="聚合方式"
      >
        {aggAllowed(type).map((a) => (
          <option key={a} value={a}>
            {AGG_SHORT[a]}
          </option>
        ))}
      </select>
    </Chip>
  );
}

function FieldList({
  onDragStart,
  onDragEnd,
  onAdd,
  onNewMeasure,
  onEditMeasure,
  onDeleteMeasure,
}: {
  onDragStart: (p: Payload) => void;
  onDragEnd: () => void;
  onAdd: (z: Zone, p: Payload) => void;
  onNewMeasure: () => void;
  onEditMeasure: (m: Measure) => void;
  onDeleteMeasure: (m: Measure) => void;
}) {
  const { tables, measures, relationships } = useStudio();
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const kw = search.trim().toLowerCase();
  const role = (t: string) => {
    const isMany = relationships.some((r) => r.manyTable === t);
    const isOne = relationships.some((r) => r.oneTable === t);
    return isMany ? "事實" : isOne ? "維度" : "";
  };

  const dragProps = (p: Payload) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      e.dataTransfer.setData("text/plain", JSON.stringify(p));
      e.dataTransfer.effectAllowed = "copy";
      onDragStart(p);
    },
    onDragEnd,
  });

  return (
    <aside className="max-h-[calc(100vh-170px)] min-h-[300px] space-y-3 overflow-y-auto rounded-xl border border-slate-700 bg-slate-800/50 p-3 lg:sticky lg:top-4">
      <input
        className="w-full rounded-md border border-slate-600 bg-slate-900 px-2 py-1.5 text-sm text-slate-100"
        placeholder="🔍 搜尋欄位…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <div>
        <div className="mb-1 flex items-center justify-between">
          <div className="text-sm font-semibold text-amber-200">⚡ 度量</div>
          <button className="rounded px-2 py-0.5 text-xs text-indigo-300 hover:bg-slate-700" onClick={onNewMeasure}>
            ＋ 新增
          </button>
        </div>
        {measures.length === 0 && <div className="text-xs text-slate-500">未有度量。用度量可以重用計算（例如「毛利率」）。</div>}
        {measures
          .filter((m) => !kw || m.name.toLowerCase().includes(kw))
          .map((m) => {
            const p: Payload = { k: "measure", id: m.id };
            return (
              <div key={m.id} className="group">
                <div {...dragProps(p)} className="flex cursor-grab items-center gap-1.5 rounded px-2 py-1 text-sm text-slate-200 hover:bg-slate-700" onClick={() => setOpen(open === m.id ? null : m.id)}>
                  <span className="text-amber-300">⚡</span>
                  <span className="truncate">{m.name}</span>
                  <span className="ml-auto hidden gap-1 group-hover:flex">
                    <button title="編輯" className="hover:text-white" onClick={(e) => (e.stopPropagation(), onEditMeasure(m))}>
                      ✎
                    </button>
                    <button title="刪除" className="hover:text-rose-300" onClick={(e) => (e.stopPropagation(), onDeleteMeasure(m))}>
                      🗑
                    </button>
                  </span>
                </div>
                {open === m.id && (
                  <div className="flex flex-wrap gap-1 px-2 pb-1">
                    <MiniBtn onClick={() => onAdd("values", p)}>＋值</MiniBtn>
                    <MiniBtn onClick={() => onEditMeasure(m)}>編輯</MiniBtn>
                    <MiniBtn onClick={() => onDeleteMeasure(m)}>刪除</MiniBtn>
                  </div>
                )}
              </div>
            );
          })}
      </div>
      {tables.map((t) => {
        const isCol = collapsed.has(t.name) && !kw;
        const cols = t.columns.filter((c) => !kw || c.name.toLowerCase().includes(kw) || t.name.toLowerCase().includes(kw));
        if (kw && cols.length === 0) return null;
        return (
          <div key={t.name}>
            <button
              className="flex w-full items-center gap-1.5 rounded px-1 py-1 text-left text-sm font-semibold text-slate-100 hover:bg-slate-700"
              onClick={() =>
                setCollapsed((s) => {
                  const n = new Set(s);
                  if (n.has(t.name)) n.delete(t.name);
                  else n.add(t.name);
                  return n;
                })
              }
            >
              <span className="w-3 text-xs text-slate-400">{isCol ? "▸" : "▾"}</span>
              <span className="truncate">▦ {t.name}</span>
              {role(t.name) && <span className="ml-auto rounded bg-slate-700 px-1.5 text-[10px] font-normal text-slate-300">{role(t.name)}</span>}
            </button>
            {!isCol &&
              cols.map((c) => {
                const p: Payload = { k: "field", table: t.name, column: c.name, type: c.type };
                const key = `${t.name}.${c.name}`;
                return (
                  <div key={key}>
                    <div {...dragProps(p)} className="ml-3 flex cursor-grab items-center gap-1.5 rounded px-2 py-1 text-sm text-slate-200 hover:bg-slate-700" onClick={() => setOpen(open === key ? null : key)}>
                      <TypeIcon type={c.type} />
                      <span className="truncate">{c.name}</span>
                    </div>
                    {open === key && (
                      <div className="ml-5 flex flex-wrap gap-1 pb-1">
                        <MiniBtn onClick={() => onAdd("rows", p)}>＋列</MiniBtn>
                        <MiniBtn onClick={() => onAdd("columns", p)}>＋欄</MiniBtn>
                        <MiniBtn onClick={() => onAdd("values", p)}>＋值</MiniBtn>
                        <MiniBtn onClick={() => onAdd("filters", p)}>＋篩選</MiniBtn>
                      </div>
                    )}
                  </div>
                );
              })}
          </div>
        );
      })}
    </aside>
  );
}

function MiniBtn({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button onClick={onClick} className="rounded border border-slate-600 bg-slate-900 px-1.5 py-0.5 text-xs text-slate-200 hover:bg-indigo-500/40">
      {children}
    </button>
  );
}

function FilterEditor({ filter, onChange, onClose }: { filter: FilterSpec; onChange: (f: FilterSpec) => void; onClose: () => void }) {
  const { tables } = useStudio();
  const type = tables.find((t) => t.name === filter.table)?.columns.find((c) => c.name === filter.column)?.type ?? "text";
  const [vals, setVals] = useState<string[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [more, setMore] = useState(false);

  useEffect(() => {
    if (filter.mode !== "in") return;
    let cancelled = false;
    getEngine()
      .query(
        `SELECT COALESCE(CAST(${ref(filter.table, filter.column)} AS VARCHAR), '(空白)') AS v FROM ${q(filter.table)} GROUP BY ${ref(filter.table, filter.column)} ORDER BY ${ref(filter.table, filter.column)} LIMIT 501`,
        501,
      )
      .then((r) => {
        if (cancelled) return;
        setMore(r.rows.length > 500);
        setVals(r.rows.slice(0, 500).map((x) => String(x[0])));
      })
      .catch((e: Error) => !cancelled && setErr(e.message));
    return () => {
      cancelled = true;
    };
  }, [filter.table, filter.column, filter.mode]);

  const shown = (vals ?? []).filter((v) => v.toLowerCase().includes(search.toLowerCase()));
  const toggle = (v: string) =>
    onChange({ ...filter, values: filter.values.includes(v) ? filter.values.filter((x) => x !== v) : [...filter.values, v] });

  return (
    <Modal title={`篩選：${filter.table}.${filter.column}`} onClose={onClose}>
      <div className="space-y-3">
        <div className="text-xs text-slate-400">
          篩選會沿住關係方向（維度 → 事實）傳播，影響報表入面所有相關表嘅數字。唔揀任何項目 = 唔篩選。
        </div>
        {filter.mode === "in" ? (
          <>
            <div className="flex gap-2">
              <input className="flex-1 rounded-md border border-slate-600 bg-slate-900 px-2 py-1.5 text-sm text-slate-100" placeholder="搜尋…" value={search} onChange={(e) => setSearch(e.target.value)} />
              <Btn onClick={() => onChange({ ...filter, values: Array.from(new Set([...filter.values, ...shown])) })}>全選</Btn>
              <Btn onClick={() => onChange({ ...filter, values: [] })}>清除</Btn>
            </div>
            {!vals && !err && (
              <div className="flex items-center gap-2 text-slate-300">
                <Spinner /> 載入選項…
              </div>
            )}
            {err && <Banner level="error">{err}</Banner>}
            {more && <Banner level="warn">相異值多過 500 個，只列出首 500 個。</Banner>}
            <div className="max-h-72 space-y-0.5 overflow-auto rounded-lg border border-slate-700 p-2">
              {shown.map((v) => (
                <label key={v} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-sm text-slate-200 hover:bg-slate-700">
                  <input type="checkbox" checked={filter.values.includes(v)} onChange={() => toggle(v)} />
                  <span className="truncate">{v}</span>
                </label>
              ))}
            </div>
          </>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            {(["min", "max"] as const).map((k) => (
              <label key={k} className="space-y-1">
                <div className="text-xs text-slate-400">{k === "min" ? "由（最細）" : "至（最大）"}</div>
                <input
                  type={type === "date" ? "date" : "number"}
                  className="w-full rounded-md border border-slate-600 bg-slate-900 px-2 py-1.5 text-sm text-slate-100"
                  value={filter[k] ?? ""}
                  onChange={(e) => onChange({ ...filter, [k]: e.target.value })}
                />
              </label>
            ))}
          </div>
        )}
        <div className="flex justify-end">
          <Btn variant="primary" onClick={onClose}>
            完成
          </Btn>
        </div>
      </div>
    </Modal>
  );
}

function DrillDown({
  drill,
  onClose,
  load,
}: {
  drill: { title: string };
  onClose: () => void;
  load: () => Promise<{ result: QueryResult; sql: string }>;
}) {
  const [data, setData] = useState<{ result: QueryResult; sql: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    load()
      .then((d) => !cancelled && setData(d))
      .catch((e: Error) => !cancelled && setErr(e.message));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="space-y-2 rounded-xl border border-indigo-500/40 bg-indigo-500/5 p-3">
      <div className="flex items-center gap-2">
        <div className="font-semibold text-white">🔎 明細（Drill-down）：{drill.title}</div>
        {data && (
          <span className="text-xs text-slate-400">
            {data.result.totalRows.toLocaleString()} 行{data.result.truncated ? "（只顯示首 5,000 行）" : ""} · {data.result.ms}ms
          </span>
        )}
        <div className="ml-auto">
          <Btn onClick={onClose}>關閉</Btn>
        </div>
      </div>
      {!data && !err && (
        <div className="flex items-center gap-2 text-sm text-slate-300">
          <Spinner /> 載入明細…
        </div>
      )}
      {err && <Banner level="error">{err}</Banner>}
      {data && (
        <VirtualTable
          rowNumbers
          height={320}
          columns={data.result.columns.map((c) => ({
            key: c,
            header: c,
            width: 150,
            align: "left",
            format: (v) => (typeof v === "number" ? formatValue(v, "number") : v == null ? "" : String(v)),
          }))}
          rows={data.result.rows}
        />
      )}
    </div>
  );
}
