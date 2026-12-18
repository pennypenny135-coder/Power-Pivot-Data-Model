"use client";
import { useEffect, useRef, useState } from "react";
import { getEngine } from "@/lib/engine-client";
import type { QueryResult } from "@/lib/protocol";
import { q } from "@/lib/sql";
import { useStudio } from "@/lib/store";
import { MAX_ROWS_PER_TABLE, MAX_TABLES } from "@/lib/types";
import { Banner, Btn, Spinner, TypeIcon, formatValue } from "./ui";
import VirtualTable from "./VirtualTable";

export default function DataTab() {
  const { tables, uploadFiles, loadDemo, downloadDemo, removeTable, setTab, busy, engine } = useStudio();
  const [selected, setSelected] = useState<string | null>(null);
  const [preview, setPreview] = useState<QueryResult | null>(null);
  const [previewErr, setPreviewErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [drag, setDrag] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const current = tables.find((t) => t.name === selected) ?? tables[0] ?? null;

  useEffect(() => {
    if (!current) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setPreviewErr(null);
    getEngine()
      .query(`SELECT * FROM ${q(current.name)} LIMIT 100`, 100)
      .then((r) => !cancelled && setPreview(r))
      .catch((e: Error) => !cancelled && setPreviewErr(e.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [current?.name, current?.rowCount]); // eslint-disable-line react-hooks/exhaustive-deps

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDrag(false);
    void uploadFiles(Array.from(e.dataTransfer.files));
  };

  return (
    <div className="space-y-5">
      <div className="grid gap-4 lg:grid-cols-3">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={onDrop}
          className={`lg:col-span-2 flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed p-8 text-center transition ${
            drag ? "border-indigo-400 bg-indigo-500/10" : "border-slate-600 bg-slate-800/40"
          }`}
        >
          <div className="text-4xl">📂</div>
          <div className="text-lg font-semibold text-white">將 Excel / CSV 拖到呢度，或者撳下面按鈕</div>
          <p className="max-w-lg text-sm text-slate-400">
            支援 .xlsx（多張工作表，每張變成一張資料表）同 .csv，可以一次揀多個檔案。每張表最多讀取 {MAX_ROWS_PER_TABLE.toLocaleString()} 行，全部合共最多 {MAX_TABLES} 張表。
            第一行會當作欄位標題。
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            <Btn variant="primary" onClick={() => inputRef.current?.click()} disabled={!!busy || engine.status === "error"}>
              選擇檔案…
            </Btn>
            <input
              ref={inputRef}
              type="file"
              multiple
              accept=".xlsx,.xlsm,.xls,.csv,.txt"
              className="hidden"
              onChange={(e) => {
                void uploadFiles(Array.from(e.target.files ?? []));
                e.target.value = "";
              }}
            />
          </div>
          <div className="mt-1 text-xs text-emerald-300">🔒 所有資料只喺你嘅瀏覽器處理，唔會上傳到任何伺服器。</div>
        </div>

        <div className="flex flex-col justify-between gap-3 rounded-xl border border-indigo-500/30 bg-gradient-to-br from-indigo-600/20 to-slate-800/40 p-5">
          <div>
            <div className="text-lg font-semibold text-white">✨ 先試下示範資料</div>
            <p className="mt-1 text-sm text-slate-300">
              一鍵載入「銷售明細 + 產品 + 地區」三張表，連同預設關係、度量同報表，即刻體驗完整流程。
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Btn variant="primary" onClick={() => void loadDemo()} disabled={!!busy || engine.status === "error"}>
              一鍵載入示範資料
            </Btn>
            <Btn onClick={() => void downloadDemo()} disabled={engine.status !== "ready"} title="下載示範 Excel，用嚟測試上載同設定還原">
              下載示範 .xlsx
            </Btn>
          </div>
        </div>
      </div>

      {tables.length === 0 ? (
        <div className="rounded-xl border border-slate-700 bg-slate-800/30 p-8 text-center text-slate-400">
          <div className="text-3xl">🗂️</div>
          <p className="mt-2">仲未有資料表。上載檔案或者載入示範資料就可以開始。</p>
          <div className="mx-auto mt-4 grid max-w-3xl gap-3 text-left text-sm sm:grid-cols-3">
            {[
              ["① 資料", "上載 Excel／CSV，每張工作表變成一張表。"],
              ["② 關係", "將 A 表欄位拖到 B 表欄位，連接多張表。"],
              ["③ 報表", "拖欄位入 Rows／Columns／Values，即時跨表出數同圖表。"],
            ].map(([t, d]) => (
              <div key={t} className="rounded-lg border border-slate-700 p-3">
                <div className="font-semibold text-slate-200">{t}</div>
                <div className="mt-1 text-slate-400">{d}</div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {tables.map((t) => (
              <button
                key={t.name}
                onClick={() => setSelected(t.name)}
                className={`rounded-lg border px-3 py-1.5 text-sm ${
                  current?.name === t.name ? "border-indigo-400 bg-indigo-500/20 text-white" : "border-slate-600 bg-slate-800 text-slate-300 hover:bg-slate-700"
                }`}
              >
                {t.name} <span className="text-xs text-slate-400">· {t.rowCount.toLocaleString()} 行</span>
                {t.truncated && <span className="ml-1 text-amber-300">⚠</span>}
              </button>
            ))}
            <div className="ml-auto">
              <Btn variant="primary" onClick={() => setTab("relations")} disabled={tables.length < 2} title={tables.length < 2 ? "需要至少兩張表" : ""}>
                下一步：建立關係 →
              </Btn>
            </div>
          </div>

          {current && (
            <div className="space-y-3 rounded-xl border border-slate-700 bg-slate-800/40 p-4">
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="text-lg font-semibold text-white">{current.name}</h2>
                <span className="text-xs text-slate-400">
                  來源：{current.fileName}
                  {current.fileName.replace(/\.[^.]+$/, "") !== current.sheetName ? ` › ${current.sheetName}` : ""} · {current.columns.length} 欄 · {current.rowCount.toLocaleString()} 行
                </span>
                <div className="ml-auto">
                  <Btn
                    variant="danger"
                    onClick={() => {
                      if (window.confirm(`移除「${current.name}」？相關關係同報表欄位會一併清除。`)) void removeTable(current.name);
                    }}
                  >
                    移除此表
                  </Btn>
                </div>
              </div>
              {current.truncated && (
                <Banner level="warn">
                  此表原有約 {current.originalRowCount.toLocaleString()} 行，超過上限，只讀取咗首 {MAX_ROWS_PER_TABLE.toLocaleString()} 行。報表數字只反映呢 {MAX_ROWS_PER_TABLE.toLocaleString()} 行；如需完整資料，請拆分檔案。
                </Banner>
              )}
              {current.warnings
                .filter((w) => !w.includes("只讀取首"))
                .map((w, i) => (
                  <Banner key={i} level="warn">
                    {w}
                  </Banner>
                ))}
              <div className="flex flex-wrap gap-1.5">
                {current.columns.map((c) => (
                  <span key={c.name} className="inline-flex items-center gap-1 rounded-md border border-slate-600 bg-slate-900/60 px-2 py-0.5 text-xs text-slate-200">
                    <TypeIcon type={c.type} /> {c.name}
                  </span>
                ))}
              </div>
              <div className="text-xs text-slate-400">預覽：首 100 行</div>
              {loading && (
                <div className="flex items-center gap-2 text-sm text-slate-400">
                  <Spinner /> 載入預覽…
                </div>
              )}
              {previewErr && <Banner level="error">預覽失敗：{previewErr}</Banner>}
              {preview && !loading && (
                <VirtualTable
                  rowNumbers
                  height={380}
                  columns={preview.columns.map((c, i) => ({
                    key: c,
                    header: c,
                    width: 150,
                    align: current.columns[i]?.type === "number" ? "right" : "left",
                    format: current.columns[i]?.type === "number" ? (v) => formatValue(v, "number") : undefined,
                  }))}
                  rows={preview.rows}
                />
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
