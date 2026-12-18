"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { downloadBuffer, getEngine } from "./engine-client";
import { buildDemoConfig } from "./demo-model";
import { clearStatsCache, detectSuggestions, type Suggestion } from "./rel-check";
import type { IngestResult } from "./protocol";
import type { Model } from "./sql";
import {
  MAX_TABLES,
  uid,
  type Measure,
  type ModelConfigFile,
  type Relationship,
  type ReportConfig,
  type TableMeta,
} from "./types";

export type Tab = "data" | "relations" | "report";
export type NoticeLevel = "info" | "success" | "warn" | "error";
export interface Notice {
  id: string;
  level: NoticeLevel;
  text: string;
}
export interface Busy {
  label: string;
  pct: number | null;
}

export const newReport = (name: string): ReportConfig => ({
  id: uid("rep"),
  name,
  rows: [],
  columns: [],
  values: [],
  filters: [],
  chart: "bar",
});

interface Studio {
  engine: { status: "idle" | "loading" | "ready" | "error"; error?: string; version?: string };
  tables: TableMeta[];
  relationships: Relationship[];
  measures: Measure[];
  reports: ReportConfig[];
  activeReportId: string;
  layout: Record<string, { x: number; y: number }>;
  suggestions: Suggestion[];
  suggestLoading: boolean;
  tab: Tab;
  busy: Busy | null;
  notices: Notice[];
  pendingConfig: ModelConfigFile | null;
  dataVersion: number;
  model: Model;
  activeReport: ReportConfig;
  // actions
  setTab: (t: Tab) => void;
  notify: (level: NoticeLevel, text: string) => void;
  dismiss: (id: string) => void;
  retryEngine: () => void;
  uploadFiles: (files: File[]) => Promise<void>;
  loadDemo: () => Promise<void>;
  downloadDemo: () => Promise<void>;
  removeTable: (name: string) => Promise<void>;
  resetAll: () => Promise<void>;
  addRelationship: (r: Omit<Relationship, "id">) => void;
  removeRelationship: (id: string) => void;
  acceptSuggestion: (s: Suggestion) => void;
  rejectSuggestion: (s: Suggestion) => void;
  setLayout: (name: string, pos: { x: number; y: number }) => void;
  saveMeasure: (m: Measure) => void;
  deleteMeasure: (id: string) => void;
  updateReport: (fn: (r: ReportConfig) => ReportConfig) => void;
  addReport: () => void;
  duplicateReport: () => void;
  deleteReport: (id: string) => void;
  setActiveReport: (id: string) => void;
  saveConfig: () => void;
  loadConfigFile: (f: File) => Promise<void>;
  applyPending: () => void;
  dismissPending: () => void;
}

const Ctx = createContext<Studio | null>(null);
export const useStudio = () => {
  const v = useContext(Ctx);
  if (!v) throw new Error("useStudio 必須喺 StudioProvider 入面使用");
  return v;
};

export function configMatch(cfg: ModelConfigFile, tables: TableMeta[]) {
  const missing: string[] = [];
  for (const s of cfg.sources) {
    const t = tables.find((x) => x.name === s.tableName);
    if (!t) missing.push(s.tableName);
    else if (!s.columns.every((c) => t.columns.some((tc) => tc.name === c.name))) missing.push(`${s.tableName}（欄位唔一致）`);
  }
  return { ok: missing.length === 0, missing };
}

function defaultLayout(names: string[], existing: Record<string, { x: number; y: number }>) {
  const out = { ...existing };
  let i = Object.keys(existing).length;
  for (const n of names) {
    if (!out[n]) {
      out[n] = { x: 30 + (i % 3) * 290, y: 30 + Math.floor(i / 3) * 40 + (i % 2) * 50 };
      i++;
    }
  }
  return out;
}

export function StudioProvider({ children }: { children: ReactNode }) {
  const [engine, setEngine] = useState<Studio["engine"]>({ status: "idle" });
  const [tables, setTables] = useState<TableMeta[]>([]);
  const [relationships, setRelationships] = useState<Relationship[]>([]);
  const [measures, setMeasures] = useState<Measure[]>([]);
  const first = useMemo(() => newReport("報表 1"), []);
  const [reports, setReports] = useState<ReportConfig[]>([first]);
  const [activeReportId, setActiveReportId] = useState<string>(first.id);
  const [layout, setLayoutState] = useState<Record<string, { x: number; y: number }>>({});
  const [rejected, setRejected] = useState<string[]>([]);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [suggestLoading, setSuggestLoading] = useState(false);
  const [tab, setTab] = useState<Tab>("data");
  const [busy, setBusy] = useState<Busy | null>(null);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [pendingConfig, setPendingConfig] = useState<ModelConfigFile | null>(null);
  const [dataVersion, setDataVersion] = useState(0);
  const tablesRef = useRef<TableMeta[]>([]);
  tablesRef.current = tables;

  const notify = useCallback((level: NoticeLevel, text: string) => {
    const id = uid("n");
    setNotices((n) => [...n.slice(-4), { id, level, text }]);
    if (level === "success" || level === "info") setTimeout(() => setNotices((n) => n.filter((x) => x.id !== id)), 6000);
  }, []);
  const dismiss = useCallback((id: string) => setNotices((n) => n.filter((x) => x.id !== id)), []);

  const startEngine = useCallback(() => {
    setEngine({ status: "loading" });
    getEngine()
      .init()
      .then((r) => setEngine({ status: "ready", version: `DuckDB ${r.version}（${r.bundle}）` }))
      .catch((e: Error) => setEngine({ status: "error", error: e.message }));
  }, []);
  useEffect(() => {
    startEngine();
  }, [startEngine]);

  const model: Model = useMemo(() => ({ tables, relationships, measures }), [tables, relationships, measures]);
  const activeReport = reports.find((r) => r.id === activeReportId) ?? reports[0];

  // ---------- 設定檔套用 ----------
  const applyConfig = useCallback(
    (cfg: ModelConfigFile, tbls: TableMeta[]) => {
      const warnings: string[] = [];
      const colOf = (t: string, c: string) => tbls.find((x) => x.name === t)?.columns.find((x) => x.name === c);
      const rels = cfg.relationships.filter((r) => {
        const a = colOf(r.manyTable, r.manyColumn);
        const b = colOf(r.oneTable, r.oneColumn);
        if (!a || !b || a.type !== b.type) {
          warnings.push(`關係「${r.manyTable}.${r.manyColumn} → ${r.oneTable}.${r.oneColumn}」搵唔到對應欄位，已略過。`);
          return false;
        }
        return true;
      });
      setRelationships(rels);
      setMeasures(cfg.measures);
      const reps = cfg.reports.length ? cfg.reports : [newReport("報表 1")];
      setReports(reps);
      setActiveReportId(cfg.activeReportId && reps.some((r) => r.id === cfg.activeReportId) ? cfg.activeReportId : reps[0].id);
      setLayoutState(defaultLayout(tbls.map((t) => t.name), cfg.layout ?? {}));
      setRejected(cfg.rejectedSuggestions ?? []);
      setPendingConfig(null);
      warnings.forEach((w) => notify("warn", w));
      notify("success", `已還原資料模型：${rels.length} 條關係、${cfg.measures.length} 個度量、${reps.length} 份報表。`);
    },
    [notify],
  );

  const handleIngest = useCallback(
    (res: IngestResult, replace: boolean) => {
      res.messages.forEach((m) => notify("warn", m));
      if (res.tables.length === 0) {
        if (res.messages.length === 0) notify("error", "冇載入到任何資料表。");
        return;
      }
      clearStatsCache();
      const next = replace ? res.tables : [...tablesRef.current, ...res.tables];
      setTables(next);
      setLayoutState((l) => defaultLayout(next.map((t) => t.name), replace ? {} : l));
      setDataVersion((v) => v + 1);
      res.tables.forEach((t) => {
        if (t.truncated) notify("warn", `「${t.name}」只讀取首 ${t.rowCount.toLocaleString()} 行（原有約 ${t.originalRowCount.toLocaleString()} 行）。`);
      });
      notify("success", `已載入 ${res.tables.length} 張表：${res.tables.map((t) => t.name).join("、")}`);
    },
    [notify],
  );

  const uploadFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      if (tablesRef.current.length >= MAX_TABLES) {
        notify("error", `最多只可以有 ${MAX_TABLES} 張表。請先移除唔需要嘅表，或者拆分檔案。`);
        return;
      }
      const ok = files.filter((f) => /\.(xlsx|xlsm|xls|csv|txt)$/i.test(f.name));
      files.filter((f) => !ok.includes(f)).forEach((f) => notify("error", `「${f.name}」格式唔支援。請上載 .xlsx、.xls 或 .csv 檔案。`));
      if (ok.length === 0) return;
      try {
        setBusy({ label: "讀取檔案…", pct: 2 });
        if (engine.status !== "ready") await getEngine().init();
        const big = ok.filter((f) => f.size > 40 * 1024 * 1024);
        big.forEach((f) => notify("warn", `「${f.name}」超過 40MB，處理可能較慢或者記憶體不足；建議拆分檔案。`));
        const inputs = [];
        for (const f of ok) inputs.push({ name: f.name, buffer: await f.arrayBuffer() });
        const res = await getEngine().call(
          "ingest",
          { files: inputs, existingNames: tablesRef.current.map((t) => t.name) },
          { transfer: inputs.map((i) => i.buffer), onProgress: (label, pct) => setBusy({ label, pct }) },
        );
        handleIngest(res, false);
      } catch (e) {
        notify("error", `上載失敗：${e instanceof Error ? e.message : String(e)}`);
      } finally {
        setBusy(null);
      }
    },
    [engine.status, handleIngest, notify],
  );

  const resetAll = useCallback(async () => {
    const names = tablesRef.current.map((t) => t.name);
    if (names.length) await getEngine().call("dropTables", { names });
    clearStatsCache();
    setTables([]);
    setRelationships([]);
    setMeasures([]);
    const r = newReport("報表 1");
    setReports([r]);
    setActiveReportId(r.id);
    setLayoutState({});
    setSuggestions([]);
    setRejected([]);
    setPendingConfig(null);
    setDataVersion((v) => v + 1);
  }, []);

  const loadDemo = useCallback(async () => {
    try {
      setBusy({ label: "準備示範資料…", pct: 2 });
      if (engine.status !== "ready") await getEngine().init();
      if (tablesRef.current.length > 0) {
        if (!window.confirm("載入示範資料會取代目前所有資料表同模型設定，繼續？")) {
          setBusy(null);
          return;
        }
        await resetAll();
      }
      const res = await getEngine().call("loadDemo", { existingNames: [] }, { onProgress: (label, pct) => setBusy({ label, pct }) });
      handleIngest(res, true);
      const cfg = buildDemoConfig(res.tables);
      applyConfig(cfg, res.tables);
      setTab("report");
    } catch (e) {
      notify("error", `載入示範資料失敗：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  }, [applyConfig, engine.status, handleIngest, notify, resetAll]);

  const downloadDemo = useCallback(async () => {
    try {
      const buf = await getEngine().call("demoXlsx", undefined);
      downloadBuffer(buf, "示範資料_銷售分析.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    } catch (e) {
      notify("error", `下載失敗：${e instanceof Error ? e.message : String(e)}`);
    }
  }, [notify]);

  const removeTable = useCallback(
    async (name: string) => {
      try {
        await getEngine().call("dropTables", { names: [name] });
      } catch (e) {
        notify("error", String(e));
        return;
      }
      clearStatsCache();
      setTables((t) => t.filter((x) => x.name !== name));
      setRelationships((r) => r.filter((x) => x.manyTable !== name && x.oneTable !== name));
      setMeasures((ms) => ms.filter((m) => m.kind !== "base" || (m.table !== name && !m.conditions.some((c) => c.table === name))));
      setReports((rs) =>
        rs.map((r) => ({
          ...r,
          rows: r.rows.filter((f) => f.table !== name),
          columns: r.columns.filter((f) => f.table !== name),
          values: r.values.filter((v) => v.kind === "measure" || v.table !== name),
          filters: r.filters.filter((f) => f.table !== name),
        })),
      );
      setLayoutState((l) => {
        const c = { ...l };
        delete c[name];
        return c;
      });
      setDataVersion((v) => v + 1);
      notify("info", `已移除「${name}」，相關關係、度量同報表欄位亦已清理。`);
    },
    [notify],
  );

  // ---------- 關係 ----------
  const addRelationship = useCallback((r: Omit<Relationship, "id">) => {
    setRelationships((rs) => [...rs, { ...r, id: uid("rel") }]);
  }, []);
  const removeRelationship = useCallback((id: string) => setRelationships((rs) => rs.filter((r) => r.id !== id)), []);
  const acceptSuggestion = useCallback(
    (s: Suggestion) => {
      addRelationship({ manyTable: s.many.table, manyColumn: s.many.column, oneTable: s.one.table, oneColumn: s.one.column });
      notify("success", `已建立關係：${s.many.table}.${s.many.column} → ${s.one.table}.${s.one.column}`);
    },
    [addRelationship, notify],
  );
  const rejectSuggestion = useCallback((s: Suggestion) => setRejected((r) => [...r, s.key]), []);
  const setLayout = useCallback((name: string, pos: { x: number; y: number }) => setLayoutState((l) => ({ ...l, [name]: pos })), []);

  // 自動偵測建議
  useEffect(() => {
    if (tables.length < 2) {
      setSuggestions([]);
      return;
    }
    let cancelled = false;
    setSuggestLoading(true);
    detectSuggestions(tables, relationships, new Set(rejected))
      .then((s) => {
        if (!cancelled) setSuggestions(s);
      })
      .catch(() => {
        if (!cancelled) setSuggestions([]);
      })
      .finally(() => {
        if (!cancelled) setSuggestLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tables, relationships, rejected]);

  // ---------- 度量 ----------
  const saveMeasure = useCallback((m: Measure) => {
    setMeasures((ms) => {
      const old = ms.find((x) => x.id === m.id);
      let next = old ? ms.map((x) => (x.id === m.id ? m : x)) : [...ms, m];
      // 改名時同步更新衍生度量公式入面嘅 [名稱]
      if (old && old.name !== m.name) {
        next = next.map((x) =>
          x.kind === "derived" ? { ...x, expr: x.expr.split(`[${old.name}]`).join(`[${m.name}]`) } : x,
        );
      }
      return next;
    });
  }, []);
  const deleteMeasure = useCallback((id: string) => {
    setMeasures((ms) => ms.filter((m) => m.id !== id));
    setReports((rs) => rs.map((r) => ({ ...r, values: r.values.filter((v) => v.measureId !== id) })));
  }, []);

  // ---------- 報表 ----------
  const updateReport = useCallback(
    (fn: (r: ReportConfig) => ReportConfig) => setReports((rs) => rs.map((r) => (r.id === activeReportId ? fn(r) : r))),
    [activeReportId],
  );
  const addReport = useCallback(() => {
    const r = newReport(`報表 ${reports.length + 1}`);
    setReports((rs) => [...rs, r]);
    setActiveReportId(r.id);
  }, [reports.length]);
  const duplicateReport = useCallback(() => {
    const r: ReportConfig = JSON.parse(JSON.stringify(activeReport));
    r.id = uid("rep");
    r.name = `${activeReport.name} (副本)`;
    setReports((rs) => [...rs, r]);
    setActiveReportId(r.id);
  }, [activeReport]);
  const deleteReport = useCallback(
    (id: string) => {
      setReports((rs) => {
        if (rs.length <= 1) return [newReport("報表 1")];
        return rs.filter((r) => r.id !== id);
      });
      setActiveReportId((cur) => {
        if (cur !== id) return cur;
        const rest = reports.filter((r) => r.id !== id);
        return rest[0]?.id ?? cur;
      });
    },
    [reports],
  );

  // 保底：activeReportId 失效時
  useEffect(() => {
    if (!reports.some((r) => r.id === activeReportId)) setActiveReportId(reports[0].id);
  }, [reports, activeReportId]);

  // ---------- 儲存／載入設定 ----------
  const buildConfig = useCallback(
    (): ModelConfigFile => ({
      version: 1,
      app: "excel-data-model-studio",
      savedAt: new Date().toISOString(),
      sources: tables.map((t) => ({ tableName: t.name, fileName: t.fileName, sheetName: t.sheetName, columns: t.columns })),
      relationships,
      measures,
      reports,
      activeReportId,
      layout,
      rejectedSuggestions: rejected,
    }),
    [tables, relationships, measures, reports, activeReportId, layout, rejected],
  );

  const saveConfig = useCallback(() => {
    const cfg = buildConfig();
    const base = (tables[0]?.fileName ?? "model").replace(/\.[^.]+$/, "");
    downloadBuffer(new Blob([JSON.stringify(cfg, null, 2)], { type: "application/json" }), `${base}.model.json`, "application/json");
    notify("success", "已儲存資料模型設定（只包含關係、度量同報表配置，唔包含你嘅資料）。");
  }, [buildConfig, notify, tables]);

  const loadConfigFile = useCallback(
    async (f: File) => {
      try {
        const cfg = JSON.parse(await f.text()) as ModelConfigFile;
        if (cfg.app !== "excel-data-model-studio" || !Array.isArray(cfg.sources) || !Array.isArray(cfg.relationships)) {
          throw new Error("唔係有效嘅 Excel Data Model Studio 設定檔");
        }
        cfg.measures ??= [];
        cfg.reports ??= [];
        const m = configMatch(cfg, tablesRef.current);
        if (m.ok) applyConfig(cfg, tablesRef.current);
        else {
          setPendingConfig(cfg);
          const files = Array.from(new Set(cfg.sources.map((s) => s.fileName)));
          notify("info", `已讀取設定檔。請上載以下檔案，之後可以一鍵還原：${files.join("、")}`);
        }
      } catch (e) {
        notify("error", `設定檔讀取失敗：${e instanceof Error ? e.message : String(e)}。請確認係由本工具儲存嘅 .json 檔案。`);
      }
    },
    [applyConfig, notify],
  );
  const applyPending = useCallback(() => {
    if (pendingConfig) applyConfig(pendingConfig, tablesRef.current);
  }, [applyConfig, pendingConfig]);
  const dismissPending = useCallback(() => setPendingConfig(null), []);

  const value: Studio = {
    engine,
    tables,
    relationships,
    measures,
    reports,
    activeReportId,
    layout,
    suggestions,
    suggestLoading,
    tab,
    busy,
    notices,
    pendingConfig,
    dataVersion,
    model,
    activeReport,
    setTab,
    notify,
    dismiss,
    retryEngine: startEngine,
    uploadFiles,
    loadDemo,
    downloadDemo,
    removeTable,
    resetAll,
    addRelationship,
    removeRelationship,
    acceptSuggestion,
    rejectSuggestion,
    setLayout,
    saveMeasure,
    deleteMeasure,
    updateReport,
    addReport,
    duplicateReport,
    deleteReport,
    setActiveReport: setActiveReportId,
    saveConfig,
    loadConfigFile,
    applyPending,
    dismissPending,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
