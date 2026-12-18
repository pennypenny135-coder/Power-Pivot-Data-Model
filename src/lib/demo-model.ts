// 示範資料嘅預設資料模型：關係 + 度量 + 報表
import type { Measure, ModelConfigFile, ReportConfig, Relationship, TableMeta } from "./types";
import { uid } from "./types";

export function buildDemoConfig(tables: TableMeta[]): ModelConfigFile {
  const sales = "銷售明細";
  const prod = "產品";
  const reg = "地區";

  const relationships: Relationship[] = [
    { id: uid("rel"), manyTable: sales, manyColumn: "產品編號", oneTable: prod, oneColumn: "產品編號" },
    { id: uid("rel"), manyTable: sales, manyColumn: "地區編號", oneTable: reg, oneColumn: "地區編號" },
  ];

  const mRev: Measure = { id: uid("m"), name: "總收入", format: "number", kind: "base", table: sales, column: "收入", agg: "sum", conditions: [] };
  const mCost: Measure = { id: uid("m"), name: "總成本", format: "number", kind: "base", table: sales, column: "成本", agg: "sum", conditions: [] };
  const mProfit: Measure = { id: uid("m"), name: "毛利", format: "number", kind: "derived", expr: "[總收入] - [總成本]" };
  const mMargin: Measure = { id: uid("m"), name: "毛利率", format: "percent", kind: "derived", expr: "([總收入] - [總成本]) / [總收入]" };
  const mOrders: Measure = { id: uid("m"), name: "訂單數", format: "number", kind: "base", table: sales, column: "訂單編號", agg: "distinct", conditions: [] };
  const mElec: Measure = {
    id: uid("m"),
    name: "電子產品收入",
    format: "number",
    kind: "base",
    table: sales,
    column: "收入",
    agg: "sum",
    conditions: [{ table: prod, column: "類別", op: "=", value: "電子產品" }],
  };
  const measures = [mRev, mCost, mProfit, mMargin, mOrders, mElec];

  const val = (m: Measure) => ({ id: uid("v"), kind: "measure" as const, measureId: m.id });
  const reports: ReportConfig[] = [
    {
      id: uid("rep"),
      name: "類別 × 區域 收入",
      rows: [{ table: prod, column: "類別" }],
      columns: [{ table: reg, column: "區域" }],
      values: [val(mRev)],
      filters: [],
      chart: "bar",
    },
    {
      id: uid("rep"),
      name: "每月收入走勢",
      rows: [{ table: sales, column: "訂單日期", grain: "month" }],
      columns: [],
      values: [val(mRev), val(mProfit)],
      filters: [],
      chart: "line",
    },
    {
      id: uid("rep"),
      name: "地區毛利率",
      rows: [{ table: reg, column: "地區" }],
      columns: [],
      values: [val(mMargin), val(mOrders)],
      filters: [],
      chart: "bar",
    },
  ];

  const layout: Record<string, { x: number; y: number }> = {
    [sales]: { x: 330, y: 60 },
    [prod]: { x: 30, y: 30 },
    [reg]: { x: 30, y: 280 },
  };

  return {
    version: 1,
    app: "excel-data-model-studio",
    savedAt: new Date().toISOString(),
    sources: tables.map((t) => ({ tableName: t.name, fileName: t.fileName, sheetName: t.sheetName, columns: t.columns })),
    relationships,
    measures,
    reports,
    activeReportId: reports[0].id,
    layout,
    rejectedSuggestions: [],
  };
}
