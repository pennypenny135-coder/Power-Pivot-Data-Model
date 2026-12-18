"use client";
import { useEffect, useMemo, useRef } from "react";
import * as echarts from "echarts/core";
import { BarChart, LineChart, PieChart } from "echarts/charts";
import { DataZoomComponent, GridComponent, LegendComponent, TooltipComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import type { ReportResult } from "@/lib/report-runner";
import type { ChartType } from "@/lib/types";
import { formatValue } from "./ui";

echarts.use([BarChart, LineChart, PieChart, GridComponent, TooltipComponent, LegendComponent, DataZoomComponent, CanvasRenderer]);

export interface ChartApi {
  png: () => string | null;
}

const MAX_CATS = 60;
const MAX_SERIES = 12;

export default function ChartPanel({
  result,
  type,
  apiRef,
}: {
  result: ReportResult;
  type: Exclude<ChartType, "table">;
  apiRef: React.MutableRefObject<ChartApi | null>;
}) {
  const elRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);

  const prepared = useMemo(() => {
    const cols = result.built.columns;
    const rowCols = cols.filter((c) => c.kind === "row");
    const valCols = cols.filter((c) => c.kind === "value");
    const idx = new Map(cols.map((c, i) => [c.alias, i]));
    const rows = result.main.rows.slice(0, MAX_CATS);
    const cats = rows.map((r) => (rowCols.length ? rowCols.map((c) => String(r[idx.get(c.alias)!] ?? "")).join(" / ") : "總計"));
    const series = valCols.slice(0, MAX_SERIES).map((c) => ({
      name: c.label,
      format: c.format,
      data: rows.map((r) => {
        const v = r[idx.get(c.alias)!];
        return typeof v === "number" && Number.isFinite(v) ? v : null;
      }),
    }));
    return {
      cats,
      series,
      cut: result.main.rows.length > MAX_CATS || valCols.length > MAX_SERIES,
    };
  }, [result]);

  useEffect(() => {
    if (!elRef.current) return;
    const chart = echarts.init(elRef.current, undefined, { renderer: "canvas" });
    chartRef.current = chart;
    apiRef.current = {
      png: () => chart.getDataURL({ type: "png", pixelRatio: 2, backgroundColor: "#0f172a" }),
    };
    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(elRef.current);
    return () => {
      ro.disconnect();
      chart.dispose();
      chartRef.current = null;
      apiRef.current = null;
    };
  }, [apiRef]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const text = "#cbd5e1";
    const { cats, series } = prepared;
    const fmt = (v: unknown, f: Parameters<typeof formatValue>[1]) => formatValue(typeof v === "number" ? v : Number(v), f);
    if (type === "pie") {
      const s = series[0];
      chart.setOption(
        {
          backgroundColor: "transparent",
          tooltip: { trigger: "item", formatter: (p: { name: string; value: number; percent: number }) => `${p.name}<br/>${s ? fmt(p.value, s.format) : p.value}（${p.percent}%）` },
          legend: { type: "scroll", bottom: 0, textStyle: { color: text } },
          series: [
            {
              name: s?.name ?? "",
              type: "pie",
              radius: ["35%", "68%"],
              center: ["50%", "46%"],
              label: { color: text },
              data: cats.map((c, i) => ({ name: c, value: s?.data[i] ?? 0 })).filter((d) => d.value !== 0),
            },
          ],
        },
        true,
      );
      return;
    }
    chart.setOption(
      {
        backgroundColor: "transparent",
        color: ["#818cf8", "#34d399", "#fbbf24", "#f472b6", "#38bdf8", "#fb923c", "#a78bfa", "#4ade80", "#f87171", "#2dd4bf", "#e879f9", "#facc15"],
        tooltip: {
          trigger: "axis",
          axisPointer: { type: type === "bar" ? "shadow" : "line" },
          valueFormatter: (v: unknown) => fmt(v, series[0]?.format ?? "number"),
        },
        legend: { type: "scroll", top: 0, textStyle: { color: text } },
        grid: { left: 60, right: 24, top: 44, bottom: cats.length > 12 ? 70 : 40, containLabel: true },
        dataZoom: cats.length > 20 ? [{ type: "slider", height: 18, bottom: 8 }, { type: "inside" }] : [],
        xAxis: { type: "category", data: cats, axisLabel: { color: text, hideOverlap: true }, axisLine: { lineStyle: { color: "#475569" } } },
        yAxis: {
          type: "value",
          axisLabel: { color: text, formatter: (v: number) => (series[0]?.format === "percent" ? `${(v * 100).toFixed(0)}%` : Math.abs(v) >= 10000 ? `${(v / 1000).toLocaleString()}k` : String(v)) },
          splitLine: { lineStyle: { color: "#334155" } },
        },
        series: series.map((s) => ({
          name: s.name,
          type,
          data: s.data,
          smooth: type === "line",
          showSymbol: cats.length <= 40,
          emphasis: { focus: "series" },
          tooltip: { valueFormatter: (v: unknown) => fmt(v, s.format) },
        })),
      },
      true,
    );
  }, [prepared, type]);

  return (
    <div>
      <div ref={elRef} className="h-[340px] w-full rounded-lg border border-slate-700 bg-slate-900/60" />
      {prepared.cut && (
        <div className="mt-1 text-xs text-amber-300">圖表只顯示首 {MAX_CATS} 個類別／{MAX_SERIES} 個系列；完整數字請睇下面嘅表格。</div>
      )}
    </div>
  );
}
