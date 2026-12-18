"use client";
import { useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";

export interface VCol {
  key: string;
  header: string;
  width?: number;
  align?: "left" | "right";
  sortable?: boolean;
  format?: (v: unknown) => string;
}

interface Props {
  columns: VCol[];
  rows: unknown[][];
  height?: number | string;
  rowHeight?: number;
  sort?: { key: string; dir: "asc" | "desc" } | null;
  onSort?: (key: string) => void;
  onRowClick?: (rowIndex: number) => void;
  onCellClick?: (rowIndex: number, colIndex: number) => void;
  footer?: unknown[] | null;
  footerLabel?: string;
  selectedRow?: number | null;
  rowNumbers?: boolean;
}

export default function VirtualTable({
  columns,
  rows,
  height = 360,
  rowHeight = 32,
  sort,
  onSort,
  onRowClick,
  onCellClick,
  footer,
  footerLabel = "總計",
  selectedRow,
  rowNumbers,
}: Props) {
  const parentRef = useRef<HTMLDivElement>(null);
  const virt = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => rowHeight,
    overscan: 12,
  });
  const numW = rowNumbers ? 52 : 0;
  const widths = columns.map((c) => c.width ?? 140);
  const totalW = widths.reduce((a, b) => a + b, 0) + numW;

  const cell = (c: VCol, v: unknown) => (c.format ? c.format(v) : v == null ? "" : String(v));

  return (
    <div ref={parentRef} className="overflow-auto rounded-lg border border-slate-700 bg-slate-900/60" style={{ height }}>
      <div style={{ width: totalW, minWidth: "100%" }}>
        <div className="sticky top-0 z-10 flex border-b border-slate-600 bg-slate-800 text-xs font-semibold text-slate-200">
          {rowNumbers && <div style={{ width: numW }} className="shrink-0 px-2 py-2 text-right text-slate-500">#</div>}
          {columns.map((c, i) => {
            const active = sort?.key === c.key;
            return (
              <div
                key={c.key}
                style={{ width: widths[i] }}
                className={`shrink-0 truncate px-3 py-2 ${c.align === "right" ? "text-right" : ""} ${c.sortable ? "cursor-pointer select-none hover:bg-slate-700" : ""}`}
                title={c.header}
                onClick={() => c.sortable && onSort?.(c.key)}
              >
                {c.header}
                {c.sortable && <span className={`ml-1 ${active ? "text-indigo-300" : "text-slate-600"}`}>{active ? (sort!.dir === "asc" ? "▲" : "▼") : "↕"}</span>}
              </div>
            );
          })}
        </div>
        <div style={{ height: virt.getTotalSize(), position: "relative" }}>
          {virt.getVirtualItems().map((v) => {
            const row = rows[v.index];
            return (
              <div
                key={v.key}
                className={`absolute left-0 flex w-full items-center border-b border-slate-800 text-sm text-slate-200 ${
                  selectedRow === v.index ? "bg-indigo-500/20" : v.index % 2 ? "bg-slate-900/40" : ""
                } ${onRowClick ? "cursor-pointer hover:bg-slate-700/50" : ""}`}
                style={{ top: 0, transform: `translateY(${v.start}px)`, height: v.size }}
                onClick={() => onRowClick?.(v.index)}
              >
                {rowNumbers && <div style={{ width: numW }} className="shrink-0 px-2 text-right text-xs text-slate-500">{v.index + 1}</div>}
                {columns.map((c, ci) => (
                  <div
                    key={c.key}
                    style={{ width: widths[ci] }}
                    className={`shrink-0 truncate px-3 ${c.align === "right" ? "text-right tabular-nums" : ""} ${onCellClick ? "hover:bg-indigo-500/20" : ""}`}
                    title={cell(c, row[ci])}
                    onClick={(e) => {
                      if (onCellClick) {
                        e.stopPropagation();
                        onCellClick(v.index, ci);
                      }
                    }}
                  >
                    {cell(c, row[ci])}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
        {footer && (
          <div className="sticky bottom-0 z-10 flex border-t-2 border-slate-500 bg-slate-800 text-sm font-semibold text-white">
            {rowNumbers && <div style={{ width: numW }} className="shrink-0" />}
            {columns.map((c, i) => (
              <div key={c.key} style={{ width: widths[i], height: rowHeight }} className={`flex shrink-0 items-center truncate px-3 ${c.align === "right" ? "justify-end tabular-nums" : ""}`}>
                {i === 0 && c.align !== "right" && footer[i] == null ? footerLabel : cell(c, footer[i])}
              </div>
            ))}
          </div>
        )}
        {rows.length === 0 && <div className="p-6 text-center text-sm text-slate-500">冇資料</div>}
      </div>
    </div>
  );
}
