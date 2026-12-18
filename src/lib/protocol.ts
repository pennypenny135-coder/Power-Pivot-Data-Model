import type { TableMeta } from "./types";

// 主執行緒 <-> Engine Worker 嘅訊息協定

export interface QueryResult {
  columns: string[];
  rows: unknown[][];
  totalRows: number;
  truncated: boolean;
  ms: number;
}

export interface IngestFileInput {
  name: string;
  buffer: ArrayBuffer;
}

export interface IngestResult {
  tables: TableMeta[];
  messages: string[];
}

export interface EngineRequestMap {
  init: { payload: undefined; result: { version: string; bundle: string } };
  ingest: {
    payload: { files: IngestFileInput[]; existingNames: string[] };
    result: IngestResult;
  };
  loadDemo: { payload: { existingNames: string[] }; result: IngestResult };
  demoXlsx: { payload: undefined; result: ArrayBuffer };
  query: { payload: { sql: string; maxRows: number }; result: QueryResult };
  dropTables: { payload: { names: string[] }; result: true };
  export: {
    payload: {
      sql: string;
      format: "xlsx" | "csv";
      sheetName: string;
      headers?: string[];
      maxRows: number;
    };
    result: ArrayBuffer;
  };
}

export type EngineRequestType = keyof EngineRequestMap;

export interface EngineRequest {
  id: number;
  type: EngineRequestType;
  payload: unknown;
}

export type EngineResponse =
  | { id: number; kind: "result"; ok: true; result: unknown }
  | { id: number; kind: "result"; ok: false; error: string }
  | { id: number; kind: "progress"; stage: string; pct: number };
