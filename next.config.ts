import type { NextConfig } from "next";
import fs from "node:fs";
import path from "node:path";

/**
 * DuckDB-WASM 嘅 .wasm 同 worker 檔案由 node_modules 複製去 public/duckdb，
 * 令瀏覽器由同源載入（唔需要外部 CDN，亦唔需要改 package.json 加 postinstall）。
 * 本機 `next dev` / `next build` 以及 Vercel build 都會執行呢段。
 */
function syncDuckDbAssets() {
  try {
    const src = path.join(process.cwd(), "node_modules", "@duckdb", "duckdb-wasm", "dist");
    const dest = path.join(process.cwd(), "public", "duckdb");
    if (!fs.existsSync(src)) return;
    fs.mkdirSync(dest, { recursive: true });
    const files = [
      "duckdb-mvp.wasm",
      "duckdb-eh.wasm",
      "duckdb-browser-mvp.worker.js",
      "duckdb-browser-eh.worker.js",
    ];
    for (const f of files) {
      const from = path.join(src, f);
      const to = path.join(dest, f);
      if (!fs.existsSync(from)) continue;
      const needCopy = !fs.existsSync(to) || fs.statSync(to).size !== fs.statSync(from).size;
      if (needCopy) fs.copyFileSync(from, to);
    }
  } catch (e) {
    console.warn("[duckdb] 複製 DuckDB 資源失敗：", e);
  }
}

syncDuckDbAssets();

const nextConfig: NextConfig = {
  reactStrictMode: true,
  async headers() {
    return [
      {
        source: "/duckdb/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
    ];
  },
};

export default nextConfig;
