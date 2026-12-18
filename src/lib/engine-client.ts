"use client";
import type { EngineRequestMap, EngineRequestType, EngineResponse, QueryResult } from "./protocol";

type ProgressCb = (stage: string, pct: number) => void;

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  onProgress?: ProgressCb;
}

class EngineClient {
  private worker: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, Pending>();
  private initP: Promise<{ version: string; bundle: string }> | null = null;

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    if (typeof Worker === "undefined") throw new Error("呢個瀏覽器唔支援 Web Worker。");
    const w = new Worker(new URL("../workers/engine.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (ev: MessageEvent<EngineResponse>) => {
      const msg = ev.data;
      const p = this.pending.get(msg.id);
      if (!p) return;
      if (msg.kind === "progress") {
        p.onProgress?.(msg.stage, msg.pct);
        return;
      }
      this.pending.delete(msg.id);
      if (msg.ok) p.resolve(msg.result);
      else p.reject(new Error(msg.error));
    };
    w.onerror = (ev) => {
      const err = new Error(`Worker 發生錯誤：${ev.message || "未知錯誤（可能係 Worker 檔案載入失敗）"}`);
      for (const [, p] of this.pending) p.reject(err);
      this.pending.clear();
      this.worker = null;
      this.initP = null;
    };
    this.worker = w;
    return w;
  }

  call<K extends EngineRequestType>(
    type: K,
    payload: EngineRequestMap[K]["payload"],
    opts: { onProgress?: ProgressCb; transfer?: Transferable[] } = {},
  ): Promise<EngineRequestMap[K]["result"]> {
    return new Promise((resolve, reject) => {
      try {
        const w = this.ensureWorker();
        const id = ++this.seq;
        this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, onProgress: opts.onProgress });
        w.postMessage({ id, type, payload }, opts.transfer ?? []);
      } catch (e) {
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    });
  }

  init() {
    if (!this.initP) {
      this.initP = this.call("init", undefined).catch((e) => {
        this.initP = null;
        throw e;
      });
    }
    return this.initP;
  }

  query(sql: string, maxRows = 5000): Promise<QueryResult> {
    return this.call("query", { sql, maxRows });
  }
}

let client: EngineClient | null = null;
export function getEngine(): EngineClient {
  if (!client) client = new EngineClient();
  return client;
}

export function downloadBuffer(buf: ArrayBuffer | Blob, fileName: string, mime: string) {
  const blob = buf instanceof Blob ? buf : new Blob([buf], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
