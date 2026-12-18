/// <reference lib="webworker" />
// Engine Worker：DuckDB-WASM 初始化、Excel/CSV 解析（SheetJS）、Arrow 註冊、SQL 查詢、匯出。
// 所有重工作都喺呢個 Worker 內執行，主執行緒只負責 UI。
import * as duckdb from "@duckdb/duckdb-wasm";
import * as arrow from "apache-arrow";
import * as XLSX from "xlsx";
import { parseWorkbook, type ParsedSheet } from "./parse";
import { buildDemoWorkbook, DEMO_FILE_NAME } from "./demo";
import type {
  EngineRequest,
  EngineResponse,
  IngestFileInput,
  IngestResult,
  QueryResult,
} from "../lib/protocol";
import { MAX_TABLES, type TableMeta } from "../lib/types";

const ctx = self as unknown as DedicatedWorkerGlobalScope;

let db: duckdb.AsyncDuckDB | null = null;
let conn: duckdb.AsyncDuckDBConnection | null = null;
let initPromise: Promise<{ version: string; bundle: string }> | null = null;

const q = (s: string) => `"${s.replace(/"/g, '""')}"`;

function post(msg: EngineResponse, transfer: Transferable[] = []) {
  ctx.postMessage(msg, transfer);
}

async function initDuckDb(): Promise<{ version: string; bundle: string }> {
  if (typeof WebAssembly === "undefined") {
    throw new Error("呢個瀏覽器唔支援 WebAssembly。");
  }
  if (typeof Worker === "undefined") {
    throw new Error("呢個瀏覽器唔支援喺 Web Worker 入面再建立 Worker（巢狀 Worker）。");
  }
  const base = new URL("/duckdb/", ctx.location.href).href;
  const bundles: duckdb.DuckDBBundles = {
    mvp: {
      mainModule: base + "duckdb-mvp.wasm",
      mainWorker: base + "duckdb-browser-mvp.worker.js",
    },
    eh: {
      mainModule: base + "duckdb-eh.wasm",
      mainWorker: base + "duckdb-browser-eh.worker.js",
    },
  };
  const bundle = await duckdb.selectBundle(bundles);
  const worker = new Worker(bundle.mainWorker as string);
  const logger = new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING);
  const instance = new duckdb.AsyncDuckDB(logger, worker);
  await instance.instantiate(bundle.mainModule, bundle.pthreadWorker);
  db = instance;
  conn = await instance.connect();
  const r = await conn.query("select version() as v");
  const version = String(r.getChildAt(0)?.get(0) ?? "");
  return { version, bundle: bundle.mainModule.includes("-eh") ? "eh" : "mvp" };
}

function ensureInit() {
  if (!initPromise) {
    initPromise = initDuckDb().catch((e) => {
      initPromise = null;
      throw e;
    });
  }
  return initPromise;
}

function getConn(): duckdb.AsyncDuckDBConnection {
  if (!conn) throw new Error("DuckDB 尚未初始化");
  return conn;
}

// ---------- Arrow → JS ----------
function toIso(ms: number, withTime: boolean): string {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "";
  const s = d.toISOString();
  return withTime ? s.slice(0, 19).replace("T", " ") : s.slice(0, 10);
}

function makeConverter(type: arrow.DataType): (v: unknown) => unknown {
  if (arrow.DataType.isDate(type)) {
    return (v) => (v == null ? null : toIso(v instanceof Date ? v.getTime() : Number(v), false));
  }
  if (arrow.DataType.isTimestamp(type)) {
    return (v) => (v == null ? null : toIso(v instanceof Date ? v.getTime() : Number(v), true));
  }
  return (v) => {
    if (v == null) return null;
    if (typeof v === "bigint") return Number(v);
    if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") return v;
    if (v instanceof Date) return v.toISOString();
    if (ArrayBuffer.isView(v)) {
      const n = Number(String(v));
      return Number.isFinite(n) ? n : String(v);
    }
    return String(v);
  };
}

async function runQuery(sql: string, maxRows: number): Promise<QueryResult> {
  const t0 = performance.now();
  const res = await getConn().query(sql);
  const columns = res.schema.fields.map((f) => f.name);
  const n = Math.min(res.numRows, maxRows);
  const vecs = columns.map((_, i) => res.getChildAt(i));
  const convs = res.schema.fields.map((f) => makeConverter(f.type));
  const rows: unknown[][] = new Array(n);
  for (let r = 0; r < n; r++) {
    const row = new Array(columns.length);
    for (let c = 0; c < columns.length; c++) {
      const vec = vecs[c];
      row[c] = convs[c](vec ? vec.get(r) : null);
    }
    rows[r] = row;
  }
  return {
    columns,
    rows,
    totalRows: res.numRows,
    truncated: res.numRows > maxRows,
    ms: Math.round(performance.now() - t0),
  };
}

// ---------- Ingest ----------
function uniqueName(base: string, taken: Set<string>): string {
  let name = base.trim() || "Table";
  let cand = name;
  let i = 2;
  while (taken.has(cand.toLowerCase())) cand = `${name}_${i++}`;
  taken.add(cand.toLowerCase());
  return cand;
}

async function registerSheet(
  sheet: ParsedSheet,
  tableName: string,
  fileName: string,
  seq: number,
): Promise<TableMeta> {
  const c = getConn();
  const rawName = `__raw_${seq}`;

  // 1) 建立 Apache Arrow Table（欄位以 c0,c1.. 命名，避開特殊字元）
  const cols: Record<string, arrow.Vector> = {};
  sheet.columns.forEach((col, i) => {
    if (col.type === "number") {
      cols[`c${i}`] = arrow.vectorFromArray(col.values as (number | null)[], new arrow.Float64());
    } else {
      cols[`c${i}`] = arrow.vectorFromArray(col.values as (string | null)[], new arrow.Utf8());
    }
  });
  const table = new arrow.Table(cols);
  const ipc = arrow.tableToIPC(table, "stream");

  // 2) 註冊為 DuckDB 暫存表，再建立正式表（轉成正確型別）
  await c.query(`DROP TABLE IF EXISTS ${q(rawName)}`);
  await c.insertArrowFromIPCStream(ipc, { name: rawName, create: true });
  const selects = sheet.columns.map((col, i) => {
    const src = `c${i}`;
    let expr: string;
    if (col.type === "number") expr = col.isInt ? `CAST(${src} AS BIGINT)` : `CAST(${src} AS DOUBLE)`;
    else if (col.type === "date") expr = col.hasTime ? `TRY_CAST(${src} AS TIMESTAMP)` : `TRY_CAST(${src} AS DATE)`;
    else expr = `CAST(${src} AS VARCHAR)`;
    return `${expr} AS ${q(col.name)}`;
  });
  await c.query(`DROP TABLE IF EXISTS ${q(tableName)}`);
  await c.query(`CREATE TABLE ${q(tableName)} AS SELECT ${selects.join(", ")} FROM ${q(rawName)}`);
  await c.query(`DROP TABLE ${q(rawName)}`);
  const cnt = await runQuery(`SELECT count(*) AS n FROM ${q(tableName)}`, 1);

  return {
    name: tableName,
    fileName,
    sheetName: sheet.sheetName,
    columns: sheet.columns.map((col) => ({ name: col.name, type: col.type })),
    rowCount: Number(cnt.rows[0][0]),
    originalRowCount: sheet.originalRowCount,
    truncated: sheet.truncated,
    warnings: sheet.warnings,
  };
}

let rawSeq = 0;

async function ingest(reqId: number, files: IngestFileInput[], existingNames: string[]): Promise<IngestResult> {
  await ensureInit();
  const taken = new Set(existingNames.map((n) => n.toLowerCase()));
  const tables: TableMeta[] = [];
  const messages: string[] = [];
  let slots = MAX_TABLES - existingNames.length;

  for (let fi = 0; fi < files.length; fi++) {
    const f = files[fi];
    const baseProgress = (fi / files.length) * 100;
    post({ id: reqId, kind: "progress", stage: `解析「${f.name}」…`, pct: baseProgress + 5 });
    let sheets: ParsedSheet[];
    try {
      sheets = parseWorkbook(f.name, f.buffer);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      messages.push(
        `「${f.name}」讀取失敗：${msg}。請確認檔案係有效嘅 .xlsx / .csv（舊式 .xls 或有密碼保護嘅檔案可能唔支援），建議用 Excel 另存為 .xlsx 後再試。`,
      );
      continue;
    }
    if (sheets.length === 0) {
      messages.push(`「${f.name}」入面搵唔到有資料嘅工作表（第一行需要係欄位標題）。`);
      continue;
    }
    for (let si = 0; si < sheets.length; si++) {
      const s = sheets[si];
      if (slots <= 0) {
        messages.push(`已達 ${MAX_TABLES} 張表上限，「${f.name}」嘅工作表「${s.sheetName}」冇載入。請先移除唔需要嘅表。`);
        continue;
      }
      post({
        id: reqId,
        kind: "progress",
        stage: `匯入「${s.sheetName}」到 DuckDB（${s.rowCount.toLocaleString()} 行）…`,
        pct: baseProgress + ((si + 0.5) / sheets.length) * (100 / files.length),
      });
      const name = uniqueName(s.sheetName, taken);
      const meta = await registerSheet(s, name, f.name, ++rawSeq);
      tables.push(meta);
      slots--;
    }
  }
  post({ id: reqId, kind: "progress", stage: "完成", pct: 100 });
  return { tables, messages };
}

// ---------- Export ----------
async function exportResult(p: {
  sql: string;
  format: "xlsx" | "csv";
  sheetName: string;
  headers?: string[];
  maxRows: number;
}): Promise<ArrayBuffer> {
  const res = await runQuery(p.sql, p.maxRows);
  const aoa: unknown[][] = [p.headers && p.headers.length === res.columns.length ? p.headers : res.columns, ...res.rows];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  if (p.format === "csv") {
    const csv = "\uFEFF" + XLSX.utils.sheet_to_csv(ws);
    const bytes = new TextEncoder().encode(csv);
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, p.sheetName.replace(/[\\/?*[\]:]/g, "_").slice(0, 31) || "Sheet1");
  const out = XLSX.write(wb, { type: "array", bookType: "xlsx" });
  const u8 = new Uint8Array(out as ArrayBuffer);
  return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
}

function toArrayBuffer(x: ArrayBuffer | Uint8Array): ArrayBuffer {
  const u8 = x instanceof Uint8Array ? x : new Uint8Array(x);
  return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
}

// ---------- RPC ----------
function friendlyError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (/out of memory|memory|allocation|RangeError: Array buffer|Invalid typed array length/i.test(msg)) {
    return `記憶體不足：${msg}。建議拆分檔案、減少表數量，或移除唔需要嘅欄位後重試。`;
  }
  return msg;
}

ctx.onmessage = async (ev: MessageEvent<EngineRequest>) => {
  const { id, type, payload } = ev.data;
  try {
    let result: unknown;
    let transfer: Transferable[] = [];
    switch (type) {
      case "init":
        result = await ensureInit();
        break;
      case "ingest": {
        const p = payload as { files: IngestFileInput[]; existingNames: string[] };
        result = await ingest(id, p.files, p.existingNames);
        break;
      }
      case "loadDemo": {
        const p = payload as { existingNames: string[] };
        const buf = toArrayBuffer(buildDemoWorkbook());
        result = await ingest(id, [{ name: DEMO_FILE_NAME, buffer: buf }], p.existingNames);
        break;
      }
      case "demoXlsx": {
        const buf = toArrayBuffer(buildDemoWorkbook());
        result = buf;
        transfer = [buf];
        break;
      }
      case "query": {
        await ensureInit();
        const p = payload as { sql: string; maxRows: number };
        result = await runQuery(p.sql, p.maxRows);
        break;
      }
      case "dropTables": {
        await ensureInit();
        const p = payload as { names: string[] };
        for (const n of p.names) await getConn().query(`DROP TABLE IF EXISTS ${q(n)}`);
        result = true;
        break;
      }
      case "export": {
        await ensureInit();
        const buf = await exportResult(
          payload as { sql: string; format: "xlsx" | "csv"; sheetName: string; headers?: string[]; maxRows: number },
        );
        result = buf;
        transfer = [buf];
        break;
      }
      default:
        throw new Error(`未知指令：${String(type)}`);
    }
    post({ id, kind: "result", ok: true, result }, transfer);
  } catch (e) {
    post({ id, kind: "result", ok: false, error: friendlyError(e) });
  }
};

export {};
