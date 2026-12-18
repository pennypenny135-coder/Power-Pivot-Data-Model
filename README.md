# Excel Data Model Studio

平民化版 Power Pivot / Power BI：上載 Excel / CSV → 建立多表關係 → 跨表拖放出數同圖表。
**純前端 web app，所有資料只喺你嘅瀏覽器處理，唔會上傳到任何伺服器。**

- Framework：Next.js 16（App Router）+ TypeScript + Tailwind CSS 4
- 資料引擎：`@duckdb/duckdb-wasm`（喺 Web Worker 入面初始化同執行所有 SQL）
- Excel 解析：SheetJS（`xlsx`，同樣喺 Worker）→ Apache Arrow（IPC）→ DuckDB table
- 圖表：ECharts（bar / line / pie）＋ virtualized 表格（`@tanstack/react-virtual`）
- 介面語言：繁體中文（香港用語）

## 快速開始

```bash
npm install
npm run dev        # http://localhost:3000
npm run build && npm start
```

> `next.config.ts` 會喺 dev / build 時自動將 `node_modules/@duckdb/duckdb-wasm/dist` 嘅
> `.wasm` 同 worker 檔複製去 `public/duckdb/`（同源載入，唔需要 CDN，亦唔需要 postinstall script）。
> 該目錄已加入 `.gitignore`。

### 部署到 Vercel

1. 將專案 push 去 Git，喺 Vercel Import Project（Framework 自動識別 Next.js，毋須任何環境變數）。
2. Build Command 用預設 `next build`。`next.config.ts` 會喺 build 開始時複製 DuckDB 資源去 `public/duckdb/`。
3. 完成。`/api/health` 只係簡單健康檢查，冇用到資料庫。

（模板入面嘅 `src/db`、`drizzle.config.json` 係平台 starter 遺留，app 本身完全冇使用。）

## 使用流程

1. **① 資料**：拖放或揀選 `.xlsx` / `.csv`（可多個檔案；每張工作表 = 一張表），預覽首 100 行。亦可一鍵「載入示範資料」。
2. **② 關係**：
   - 每張表係一張可拖曳卡片，列出所有欄位同類型圖示（`Aa` 文字、`123` 數字、📅 日期）。
   - 將 A 表欄位**拖到** B 表欄位 → 彈出檢查視窗（唯一性、類型、配對率、循環）→ 確認建立。
   - 自動偵測：同名同類型欄位會出現「建議關係」，可一鍵接受或拒絕。
   - 點擊連線 → 「刪除關係」；亦可喺清單刪除。手機／無法拖放時可用「手動新增關係」。
3. **③ 報表**：左側欄位按表分組（可摺疊、可搜尋）＋「度量」區；拖到 Rows / Columns / Values / Filters
   （或撳欄位後用「＋列／＋欄／＋值／＋篩選」）。即時出 pivot 表、圖表（長條／折線／圓餅）、drill-down 明細。
4. **匯出**：Excel（.xlsx）/ CSV（UTF-8 BOM，Excel 開得中文）/ PNG（圖表）。
5. **儲存／載入模型設定**：右上角「💾 儲存模型設定」下載 `.model.json`（只含關係、度量、報表配置、卡片位置，**不含資料**）。
   下次上載同名檔案後，「📥 載入設定」→ 出現「一鍵還原」。

## 架構

```
src/
  app/                    Next.js App Router（page.tsx 只掛載 StudioApp）
  components/             DataTab / RelationsTab / ReportTab / MeasureBuilder / ChartPanel / VirtualTable …
  lib/
    engine-client.ts      主執行緒 <-> Worker RPC（含 progress callback）
    protocol.ts           Worker 訊息型別
    graph.ts              關係圖 + JOIN 路徑推導（BFS 最短路徑、循環檢查）
    sql.ts                SQL 生成器（Rows/Columns/Values/Filters/度量 → DuckDB SQL）
    measure-expr.ts       衍生度量表達式 parser（[度量] + - * / 括號）
    rel-check.ts          關係基數／類型／配對率檢查 + 自動偵測建議
    report-runner.ts      執行報表（combo 查詢 → pivot SQL → 完整性檢查）
    store.tsx             全域狀態（React Context）+ 設定檔儲存／還原
    demo-model.ts         示範資料嘅預設關係、度量、報表
  workers/
    engine.worker.ts      Web Worker：DuckDB 初始化、上載解析、Arrow 註冊、查詢、匯出
    parse.ts              SheetJS 解析 + 類型推斷
    demo.ts               喺 Worker 內產生示範 xlsx
```

### 點樣確保主執行緒唔凍結

- `engine.worker.ts` 負責 SheetJS 解析、Arrow 建表、DuckDB 查詢同 Excel/CSV 匯出；DuckDB 本身再以其官方 worker 執行（巢狀 Worker）。
- 主執行緒只做 UI 同組 SQL 字串；上載／匯入顯示進度條（Worker 會回報 progress）；報表計算顯示 loading。
- **所有聚合、JOIN、篩選、排序、pivot 展開都係 SQL**（Columns 用 `CASE WHEN` 條件聚合；排序重新發出 `ORDER BY`）。
  主執行緒冇任何逐行計算 loop（只有將結果行交畀 UI 渲染）。

### JOIN 路徑規則

- 關係係有方向嘅邊：`多端(fact) → 一端(dimension)`；filter 只由「一」傳去「多」。
- 報表用到嘅表集合 → 對每個候選主表做 BFS（只沿 many→one 方向）→ 揀「可到達所有需要嘅表、而且總 JOIN 步數最少」嘅主表，用 `LEFT JOIN`。
  兩張維度表（例如「產品」同「地區」）冇直接關係時，會經由共同嘅事實表連接，並提示。
- 搵唔到路徑 → 明確提示「呢兩個欄位冇關係連接」，**絕不會產生 cross join**。
- JOIN 後行數大過主表 → 顯示「疑似數據翻倍」警告，建議檢視關係方向。

### 度量（Measure）

- 基本度量：事實表（係某條關係「多」端嘅表；未有關係時所有表）嘅欄位 + 聚合（Sum / Count / Average / Min / Max / Distinct Count）
  + 可選固定篩選條件（可跨表，例如 `產品.類別 = 電子產品`；多個條件為 AND）。
  Sum / Average / Min / Max 限數字欄位；Count / Distinct Count 可用於任何欄位。
- 衍生度量：`[度量A] + [度量B]`、`( [收入] - [成本] ) / [收入]` 等四則運算（除以 0 → 空白）。改名時其他公式內嘅 `[名稱]` 會同步更新。
- 不支援 DAX（CALCULATE、時間智能、迭代函數等）；UI 內亦有說明。度量最終全部翻譯成 DuckDB SQL。

## Assumptions（未明確指定時採用嘅預設）

1. 每張工作表第一行係欄位標題；全空行／全空欄會被忽略；重複欄位名會自動加 `_2`。
2. 欄位類型以 SheetJS 儲存格類型推斷：全數字 → 數字；日期格式嘅數字 → 日期；混合 → 整欄當文字（並提示）。
   文字型數字（例如 `"001"`）保持文字。
3. 兩個關係欄位類型必須一致（文字↔文字、數字↔數字、日期↔日期），否則阻止並建議喺 Excel 統一格式。
4. 兩張表之間最多只可有一條關係（避免 role-playing dimension 令 JOIN 路徑含糊）；唔允許形成循環。
5. 兩邊欄位都係唯一（一對一）時，將行數較少嘅表當「一」端，用戶可喺檢查視窗改選。
6. 「一」端欄位嘅唯一性以非空值計算（忽略 NULL）。
7. 報表一律以 `LEFT JOIN` 由主表（事實表）出發，配唔到嘅維度值顯示為「(空白)」，並提示配對率。
8. 日期欄位放入 Rows／Columns 時預設「按月」分組，可改按日／季／年。
9. 結果行數上限 5,000（pivot）；Columns 組合上限 40；drill-down 上限 5,000 行；圖表最多顯示 60 個類別、12 個系列；匯出上限 200,000 行。
10. Pivot 表嘅「總計」行以獨立 SQL 計算（唔係將分組結果相加），所以平均、相異計數、比率度量嘅總計都正確。
11. CSV 先以 UTF-8 解碼，失敗時改用 Big5（香港 Excel 常見編碼）。
12. 每張表最多 10,000 行（超過只讀首 10,000 行並提示）、最多 5 張表、最多 10 條關係。
13. PNG 匯出由 ECharts canvas（主執行緒）產生，因為 canvas 屬於 DOM；Excel／CSV 匯出則完全喺 Worker 執行。
14. 儲存嘅設定檔以「表名 + 欄位名」配對資料；欄位唔一致時唔會套用，會提示仲欠邊啲表。
15. 示範資料由 Worker 即時產生 xlsx 再經同一條上載流程匯入（亦可下載該 xlsx 測試設定還原）。

## 瀏覽器要求

需要支援 WebAssembly、Web Worker（含 Worker 內再建立 Worker）：Chrome / Edge 90+、Firefox 100+、Safari 15.5+。
初始化失敗時畫面會顯示具體錯誤同要求。唔使用 SharedArrayBuffer / COOP-COEP，部署毋須特別 header。

## 已知限制

- 上限以內（10,000 行 × 5 表）嘅資料量為目標；更大資料建議先拆分。
- 手機可用（可摺疊欄位、點擊加入欄位、手動新增關係），但主要針對 desktop；關係畫布嘅拖放喺觸控裝置上以「手動新增」代替。
