"use client";
import { useRef } from "react";
import { StudioProvider, configMatch, useStudio, type Tab } from "@/lib/store";
import { Banner, Btn, Spinner } from "./ui";
import DataTab from "./DataTab";
import RelationsTab from "./RelationsTab";
import ReportTab from "./ReportTab";

export default function StudioApp() {
  return (
    <StudioProvider>
      <Shell />
    </StudioProvider>
  );
}

function Shell() {
  const {
    tab,
    setTab,
    tables,
    relationships,
    engine,
    retryEngine,
    busy,
    notices,
    dismiss,
    saveConfig,
    loadConfigFile,
    pendingConfig,
    applyPending,
    dismissPending,
  } = useStudio();
  const cfgInput = useRef<HTMLInputElement>(null);

  const tabs: { id: Tab; label: string; sub: string }[] = [
    { id: "data", label: "① 資料", sub: `${tables.length} 張表` },
    { id: "relations", label: "② 關係", sub: `${relationships.length} 條` },
    { id: "report", label: "③ 報表", sub: "拖放出數" },
  ];
  const match = pendingConfig ? configMatch(pendingConfig, tables) : null;

  return (
    <div className="min-h-screen bg-slate-900 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-950/70 backdrop-blur">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-3 px-4 py-3">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-500 to-fuchsia-500 text-lg">◈</div>
            <div>
              <h1 className="text-base font-bold leading-tight text-white">Excel Data Model Studio</h1>
              <div className="text-[11px] leading-tight text-slate-400">平民化 Power Pivot：多表關係 + 跨表報表</div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3 py-1 text-xs text-emerald-200" title="DuckDB 同 Excel 解析全部喺本機瀏覽器 Web Worker 執行">
            🔒 所有資料只喺你嘅瀏覽器處理，唔會上傳
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-slate-500">
              {engine.status === "loading" && (
                <span className="inline-flex items-center gap-1">
                  <Spinner className="h-3 w-3" /> 啟動 DuckDB…
                </span>
              )}
              {engine.status === "ready" && engine.version}
            </span>
            <Btn onClick={saveConfig} disabled={tables.length === 0} title="儲存關係、度量同報表配置（唔包含資料）">
              💾 儲存模型設定
            </Btn>
            <Btn onClick={() => cfgInput.current?.click()} title="載入之前儲存嘅 .json 設定檔">
              📥 載入設定
            </Btn>
            <input
              ref={cfgInput}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void loadConfigFile(f);
                e.target.value = "";
              }}
            />
          </div>
        </div>
        <nav className="mx-auto flex max-w-[1600px] gap-1 px-4">
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`rounded-t-lg border-b-2 px-5 py-2.5 text-sm font-semibold transition ${
                tab === t.id ? "border-indigo-400 bg-slate-900 text-white" : "border-transparent text-slate-400 hover:text-slate-200"
              }`}
            >
              {t.label} <span className="ml-1 text-xs font-normal text-slate-500">{t.sub}</span>
            </button>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-[1600px] space-y-4 px-4 py-5">
        {engine.status === "error" && (
          <Banner
            level="error"
            action={
              <Btn onClick={retryEngine} variant="primary">
                重試
              </Btn>
            }
          >
            <div className="font-semibold">DuckDB 初始化失敗</div>
            <div className="mt-1 break-all">錯誤訊息：{engine.error}</div>
            <div className="mt-2 text-sm">
              瀏覽器要求：需要支援 WebAssembly 同 Web Worker（包括 Worker 內再建立 Worker）嘅新版瀏覽器，例如 Chrome／Edge 90+、Firefox 100+、Safari 15.5+。請避免使用
              私密瀏覽模式或過舊嘅瀏覽器；如果公司網絡封鎖咗 .wasm 檔案，請同 IT 部門確認。亦可以嘗試重新整理頁面。
            </div>
          </Banner>
        )}

        {pendingConfig && match && (
          <Banner
            level={match.ok ? "success" : "info"}
            action={
              <div className="flex gap-2">
                <Btn variant="primary" onClick={applyPending} disabled={!match.ok}>
                  一鍵還原
                </Btn>
                <Btn onClick={dismissPending}>略過</Btn>
              </div>
            }
          >
            {match.ok ? (
              <>已偵測到同設定檔相符嘅資料表，可以一鍵還原關係、度量同報表配置。</>
            ) : (
              <>
                已載入設定檔，等待上載對應檔案：
                {Array.from(new Set(pendingConfig.sources.map((s) => s.fileName))).join("、")}（仲欠：{match.missing.join("、")}）
              </>
            )}
          </Banner>
        )}

        {tab === "data" && <DataTab />}
        {tab === "relations" && <RelationsTab />}
        {tab === "report" && <ReportTab />}
      </main>

      <footer className="mx-auto max-w-[1600px] px-4 pb-8 text-center text-xs text-slate-500">
        Excel Data Model Studio · DuckDB-WASM + SheetJS + ECharts · 資料只留喺你部機，關閉頁面後即清除
      </footer>

      {/* Toasts */}
      <div className="fixed right-4 top-4 z-[60] flex w-[min(420px,calc(100vw-2rem))] flex-col gap-2">
        {notices.map((n) => (
          <div
            key={n.id}
            className={`rounded-lg border px-3 py-2 text-sm shadow-xl ${
              { info: "border-sky-500/50 bg-slate-800", success: "border-emerald-500/50 bg-slate-800", warn: "border-amber-500/60 bg-slate-800", error: "border-rose-500/60 bg-slate-800" }[n.level]
            }`}
          >
            <div className="flex items-start gap-2">
              <span>{{ info: "ℹ️", success: "✅", warn: "⚠️", error: "⛔" }[n.level]}</span>
              <div className="flex-1 leading-relaxed text-slate-100">{n.text}</div>
              <button className="text-slate-400 hover:text-white" onClick={() => dismiss(n.id)} aria-label="關閉">
                ✕
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* 進度 */}
      {busy && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50">
          <div className="w-[min(420px,90vw)] rounded-xl border border-slate-600 bg-slate-800 p-5 shadow-2xl">
            <div className="flex items-center gap-2 font-semibold text-white">
              <Spinner className="h-5 w-5" /> 處理中，請稍候…
            </div>
            <div className="mt-2 text-sm text-slate-300">{busy.label}</div>
            <div className="mt-3 h-2 overflow-hidden rounded bg-slate-700">
              <div className="h-full rounded bg-indigo-400 transition-all" style={{ width: `${Math.max(5, Math.min(100, busy.pct ?? 10))}%` }} />
            </div>
            <div className="mt-2 text-xs text-slate-500">畫面唔會凍結：解析同匯入喺背景 Worker 執行。</div>
          </div>
        </div>
      )}
    </div>
  );
}
