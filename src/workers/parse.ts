// SheetJS 解析（只喺 Web Worker 內執行）
import * as XLSX from "xlsx";
import type { ColType } from "../lib/types";
import { MAX_ROWS_PER_TABLE } from "../lib/types";

export interface ParsedColumn {
  name: string;
  type: ColType;
  isInt: boolean;
  hasTime: boolean;
  values: (string | number | null)[];
}

export interface ParsedSheet {
  sheetName: string;
  columns: ParsedColumn[];
  rowCount: number;
  originalRowCount: number;
  truncated: boolean;
  warnings: string[];
}

function decodeText(buf: ArrayBuffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    try {
      // 香港 Excel 另存 CSV 經常係 Big5 / ANSI
      return new TextDecoder("big5").decode(buf);
    } catch {
      return new TextDecoder("utf-8").decode(buf);
    }
  }
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

type Cell = { t: string; v?: unknown; w?: string; z?: string | number };

type Raw = { k: "n" | "s" | "d"; v: number | string; time?: boolean };

function readCell(cell: Cell | undefined): Raw | null {
  if (!cell) return null;
  switch (cell.t) {
    case "n": {
      const v = cell.v as number;
      if (typeof v !== "number" || !Number.isFinite(v)) return null;
      if (cell.z && typeof cell.z === "string" && XLSX.SSF.is_date(cell.z)) {
        const p = XLSX.SSF.parse_date_code(v);
        if (p && p.y > 0) {
          const hasTime = p.H !== 0 || p.M !== 0 || Math.floor(p.S) !== 0;
          let s = `${pad(p.y, 4)}-${pad(p.m)}-${pad(p.d)}`;
          if (hasTime) s += ` ${pad(p.H)}:${pad(p.M)}:${pad(Math.floor(p.S))}`;
          return { k: "d", v: s, time: hasTime };
        }
      }
      return { k: "n", v };
    }
    case "d": {
      const d = cell.v as Date;
      if (!(d instanceof Date) || Number.isNaN(d.getTime())) return null;
      return { k: "d", v: d.toISOString().slice(0, 10), time: false };
    }
    case "b":
      return { k: "s", v: cell.v ? "TRUE" : "FALSE" };
    case "s": {
      const s = String(cell.v ?? "").trim();
      return s === "" ? null : { k: "s", v: s };
    }
    default:
      return null;
  }
}

export function parseWorkbook(fileName: string, buffer: ArrayBuffer): ParsedSheet[] {
  const isCsv = /\.(csv|txt|tsv)$/i.test(fileName);
  const opts = { cellNF: true, sheetRows: MAX_ROWS_PER_TABLE + 1 } as XLSX.ParsingOptions;
  let wb: XLSX.WorkBook;
  let csvLines = 0;
  if (isCsv) {
    const text = decodeText(buffer);
    csvLines = (text.match(/\n/g) || []).length;
    wb = XLSX.read(text, { ...opts, type: "string" });
  } else {
    wb = XLSX.read(new Uint8Array(buffer), { ...opts, type: "array" });
  }

  const out: ParsedSheet[] = [];
  const baseName = fileName.replace(/\.[^.]+$/, "");

  for (const sn of wb.SheetNames) {
    const ws = wb.Sheets[sn];
    if (!ws || !ws["!ref"]) continue;
    const range = XLSX.utils.decode_range(ws["!ref"]);
    const fullRefStr = (ws as Record<string, unknown>)["!fullref"] as string | undefined;
    const fullRange = fullRefStr ? XLSX.utils.decode_range(fullRefStr) : range;
    const warnings: string[] = [];

    const headerRow = range.s.r;
    const lastRow = Math.min(range.e.r, headerRow + MAX_ROWS_PER_TABLE);
    const nCols = range.e.c - range.s.c + 1;

    // 逐欄收集
    const raw: (Raw | null)[][] = Array.from({ length: nCols }, () => []);
    const headers: string[] = [];
    for (let c = 0; c < nCols; c++) {
      const hc = ws[XLSX.utils.encode_cell({ r: headerRow, c: range.s.c + c })] as Cell | undefined;
      headers.push(hc ? String(hc.w ?? hc.v ?? "").trim() : "");
    }
    let rowCount = 0;
    for (let r = headerRow + 1; r <= lastRow; r++) {
      let any = false;
      const vals: (Raw | null)[] = [];
      for (let c = 0; c < nCols; c++) {
        const v = readCell(ws[XLSX.utils.encode_cell({ r, c: range.s.c + c })] as Cell | undefined);
        if (v) any = true;
        vals.push(v);
      }
      if (!any) continue; // 跳過全空行
      for (let c = 0; c < nCols; c++) raw[c].push(vals[c]);
      rowCount++;
    }

    let originalRowCount = fullRange.e.r - fullRange.s.r; // 扣除標題行
    const truncated = fullRange.e.r > lastRow || (isCsv && csvLines > MAX_ROWS_PER_TABLE + 1);
    if (isCsv && truncated) originalRowCount = Math.max(csvLines, MAX_ROWS_PER_TABLE + 1);
    if (!truncated) originalRowCount = rowCount;

    const used = new Set<string>();
    const columns: ParsedColumn[] = [];
    for (let c = 0; c < nCols; c++) {
      const col = raw[c];
      let nNum = 0;
      let nStr = 0;
      let nDate = 0;
      let hasTime = false;
      let isInt = true;
      for (const v of col) {
        if (!v) continue;
        if (v.k === "n") {
          nNum++;
          if (!Number.isInteger(v.v as number) || Math.abs(v.v as number) > 9e15) isInt = false;
        } else if (v.k === "d") {
          nDate++;
          if (v.time) hasTime = true;
        } else nStr++;
      }
      if (nNum + nStr + nDate === 0) continue; // 全空欄
      let name = headers[c];
      if (!name) name = `欄位${c + 1}`;
      let uniq = name;
      let i = 2;
      while (used.has(uniq.toLowerCase())) uniq = `${name}_${i++}`;
      used.add(uniq.toLowerCase());
      if (uniq !== name) warnings.push(`欄位名稱重複：「${name}」已改名為「${uniq}」。`);

      let type: ColType = "text";
      if (nStr === 0 && nDate === 0) type = "number";
      else if (nStr === 0 && nNum === 0) type = "date";
      else if ((nNum > 0 && (nStr > 0 || nDate > 0)) || (nDate > 0 && nStr > 0)) {
        warnings.push(
          `欄位「${uniq}」混合咗數字、日期同文字（數字 ${nNum}、日期 ${nDate}、文字 ${nStr}），已全部當文字處理。建議喺 Excel 統一格式後重新上載。`,
        );
      }
      const values: (string | number | null)[] = col.map((v) => {
        if (!v) return null;
        if (type === "number") return v.v as number;
        return String(v.v);
      });
      columns.push({ name: uniq, type, isInt: type === "number" && isInt, hasTime, values });
    }

    if (columns.length === 0) continue;
    if (truncated) {
      warnings.unshift(
        `「${sn}」超過 ${MAX_ROWS_PER_TABLE.toLocaleString()} 行（原有約 ${originalRowCount.toLocaleString()} 行），只讀取首 ${MAX_ROWS_PER_TABLE.toLocaleString()} 行。如需完整資料，請拆分檔案。`,
      );
    }
    out.push({
      sheetName: isCsv ? baseName : sn,
      columns,
      rowCount,
      originalRowCount,
      truncated,
      warnings,
    });
  }
  return out;
}
