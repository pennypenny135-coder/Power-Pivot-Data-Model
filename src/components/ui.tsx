"use client";
import type { ReactNode } from "react";
import type { ColType, NumFormat } from "@/lib/types";

export function Spinner({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg className={`animate-spin ${className}`} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" opacity="0.25" />
      <path d="M22 12a10 10 0 0 0-10-10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function TypeIcon({ type, className = "" }: { type: ColType; className?: string }) {
  const map: Record<ColType, { t: string; c: string; title: string }> = {
    text: { t: "Aa", c: "bg-sky-500/15 text-sky-300 ring-sky-500/30", title: "文字" },
    number: { t: "123", c: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30", title: "數字" },
    date: { t: "📅", c: "bg-amber-500/15 text-amber-300 ring-amber-500/30", title: "日期" },
  };
  const m = map[type];
  return (
    <span
      title={m.title}
      className={`inline-flex h-5 min-w-6 shrink-0 items-center justify-center rounded px-1 text-[10px] font-bold ring-1 ${m.c} ${className}`}
    >
      {m.t}
    </span>
  );
}

export function Banner({
  level,
  children,
  action,
}: {
  level: "info" | "warn" | "error" | "success";
  children: ReactNode;
  action?: ReactNode;
}) {
  const cls = {
    info: "border-sky-500/30 bg-sky-500/10 text-sky-100",
    warn: "border-amber-500/40 bg-amber-500/10 text-amber-100",
    error: "border-rose-500/40 bg-rose-500/10 text-rose-100",
    success: "border-emerald-500/30 bg-emerald-500/10 text-emerald-100",
  }[level];
  const icon = { info: "ℹ️", warn: "⚠️", error: "⛔", success: "✅" }[level];
  return (
    <div className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${cls}`}>
      <span aria-hidden>{icon}</span>
      <div className="min-w-0 flex-1 leading-relaxed">{children}</div>
      {action}
    </div>
  );
}

export function Btn({
  children,
  onClick,
  variant = "default",
  disabled,
  title,
  className = "",
  type = "button",
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: "default" | "primary" | "danger" | "ghost";
  disabled?: boolean;
  title?: string;
  className?: string;
  type?: "button" | "submit";
}) {
  const v = {
    default: "bg-slate-700/70 hover:bg-slate-600 text-slate-100 border-slate-600",
    primary: "bg-indigo-500 hover:bg-indigo-400 text-white border-indigo-400",
    danger: "bg-rose-600/80 hover:bg-rose-500 text-white border-rose-500",
    ghost: "bg-transparent hover:bg-slate-700/60 text-slate-200 border-transparent",
  }[variant];
  return (
    <button
      type={type}
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex items-center justify-center gap-1.5 rounded-md border px-3 py-1.5 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${v} ${className}`}
    >
      {children}
    </button>
  );
}

export function Modal({
  title,
  onClose,
  children,
  width = "max-w-xl",
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  width?: string;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-auto bg-black/60 p-4 pt-16" onClick={onClose}>
      <div
        className={`w-full ${width} rounded-xl border border-slate-600 bg-slate-800 shadow-2xl`}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal
      >
        <div className="flex items-center justify-between border-b border-slate-700 px-4 py-3">
          <h3 className="text-base font-semibold text-white">{title}</h3>
          <button onClick={onClose} className="rounded px-2 text-slate-400 hover:bg-slate-700 hover:text-white" aria-label="關閉">
            ✕
          </button>
        </div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}

export function formatValue(v: unknown, format: NumFormat = "number"): string {
  if (v == null) return "";
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return "";
    if (format === "percent") return `${(v * 100).toLocaleString("en-US", { maximumFractionDigits: 1, minimumFractionDigits: 1 })}%`;
    if (format === "decimal") return v.toLocaleString("en-US", { maximumFractionDigits: 2, minimumFractionDigits: 2 });
    return v.toLocaleString("en-US", { maximumFractionDigits: Number.isInteger(v) ? 0 : 2 });
  }
  return String(v);
}
