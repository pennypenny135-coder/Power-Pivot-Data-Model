// 全域型別定義：資料表、關係、度量、報表配置、模型設定檔

export type ColType = "text" | "number" | "date";

export interface ColumnMeta {
  name: string;
  type: ColType;
}

export interface TableMeta {
  /** 同 DuckDB table 名相同（亦係顯示名稱） */
  name: string;
  fileName: string;
  sheetName: string;
  columns: ColumnMeta[];
  /** 實際載入 DuckDB 嘅行數 */
  rowCount: number;
  /** 原檔案行數（若已知） */
  originalRowCount: number;
  truncated: boolean;
  warnings: string[];
}

/** 一對多關係：one 端（dimension）篩選 many 端（fact） */
export interface Relationship {
  id: string;
  manyTable: string;
  manyColumn: string;
  oneTable: string;
  oneColumn: string;
}

export type Agg = "sum" | "count" | "avg" | "min" | "max" | "distinct";
export type Grain = "day" | "month" | "quarter" | "year";
export type NumFormat = "number" | "decimal" | "percent";

export interface FieldRef {
  table: string;
  column: string;
  /** 日期欄位嘅分組粒度 */
  grain?: Grain;
}

export type CondOp = "=" | "<>" | ">" | ">=" | "<" | "<=" | "contains";

export interface MeasureCondition {
  table: string;
  column: string;
  op: CondOp;
  value: string;
}

export interface BaseMeasure {
  id: string;
  name: string;
  format: NumFormat;
  kind: "base";
  table: string;
  column: string;
  agg: Agg;
  conditions: MeasureCondition[];
}

export interface DerivedMeasure {
  id: string;
  name: string;
  format: NumFormat;
  kind: "derived";
  /** 例如 ([收入] - [成本]) / [收入] */
  expr: string;
}

export type Measure = BaseMeasure | DerivedMeasure;

export interface ValueSpec {
  id: string;
  kind: "field" | "measure";
  table?: string;
  column?: string;
  agg?: Agg;
  measureId?: string;
}

export interface FilterSpec {
  id: string;
  table: string;
  column: string;
  mode: "in" | "range";
  /** mode = in：選中嘅值（空陣列 = 不篩選） */
  values: string[];
  min?: string;
  max?: string;
}

export type ChartType = "bar" | "line" | "pie" | "table";

export interface ReportConfig {
  id: string;
  name: string;
  rows: FieldRef[];
  columns: FieldRef[];
  values: ValueSpec[];
  filters: FilterSpec[];
  chart: ChartType;
  sort?: { key: string; dir: "asc" | "desc" };
}

export interface ModelConfigFile {
  version: 1;
  app: "excel-data-model-studio";
  savedAt: string;
  sources: {
    tableName: string;
    fileName: string;
    sheetName: string;
    columns: ColumnMeta[];
  }[];
  relationships: Relationship[];
  measures: Measure[];
  reports: ReportConfig[];
  activeReportId: string | null;
  layout: Record<string, { x: number; y: number }>;
  rejectedSuggestions: string[];
}

export const AGG_LABEL: Record<Agg, string> = {
  sum: "加總 Sum",
  count: "計數 Count",
  avg: "平均 Average",
  min: "最小 Min",
  max: "最大 Max",
  distinct: "相異計數 Distinct Count",
};

export const AGG_SHORT: Record<Agg, string> = {
  sum: "加總",
  count: "計數",
  avg: "平均",
  min: "最小",
  max: "最大",
  distinct: "相異計數",
};

export const GRAIN_LABEL: Record<Grain, string> = {
  day: "日",
  month: "月",
  quarter: "季",
  year: "年",
};

export const MAX_ROWS_PER_TABLE = 10000;
export const MAX_TABLES = 5;
export const MAX_RELATIONSHIPS = 10;

let idCounter = 0;
export function uid(prefix = "id"): string {
  idCounter += 1;
  return `${prefix}_${Date.now().toString(36)}${idCounter.toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}
