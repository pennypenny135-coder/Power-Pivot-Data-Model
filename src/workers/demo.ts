// 內建示範資料：銷售明細 + 產品 + 地區（喺 Worker 內產生 xlsx，再行同一條上載流程）
import * as XLSX from "xlsx";

function mulberry32(a: number) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const excelSerial = (y: number, m: number, d: number) => Math.floor(Date.UTC(y, m - 1, d) / 86400000) + 25569;

export const DEMO_FILE_NAME = "示範資料_銷售分析.xlsx";

export function buildDemoWorkbook(): ArrayBuffer {
  const rnd = mulberry32(20240601);
  const pick = <T,>(arr: T[]) => arr[Math.floor(rnd() * arr.length)];

  const products = [
    ["P001", "智能手機 X1", "電子產品", "星河", 5200, 3600],
    ["P002", "藍牙耳機 Pro", "電子產品", "星河", 1100, 600],
    ["P003", "平板電腦 Air", "電子產品", "星河", 3900, 2800],
    ["P004", "智能手錶 S", "電子產品", "星河", 1800, 1100],
    ["P005", "電飯煲 3L", "家居用品", "家悅", 780, 420],
    ["P006", "空氣炸鍋", "家居用品", "家悅", 990, 560],
    ["P007", "吸塵機器人", "家居用品", "家悅", 2600, 1700],
    ["P008", "記憶棉枕頭", "家居用品", "安睡", 360, 150],
    ["P009", "棉質恤衫", "服飾", "城市線", 320, 140],
    ["P010", "牛仔褲", "服飾", "城市線", 520, 260],
    ["P011", "運動外套", "服飾", "跑跑", 880, 430],
    ["P012", "跑步鞋", "服飾", "跑跑", 1050, 560],
    ["P013", "手沖咖啡豆", "食品飲品", "豆語", 180, 85],
    ["P014", "即食燕麥", "食品飲品", "穀穀", 85, 42],
    ["P015", "有機茶包", "食品飲品", "茗香", 120, 58],
    ["P016", "果仁禮盒", "食品飲品", "穀穀", 260, 130],
  ];
  const regions = [
    ["R01", "中西區", "香港島"],
    ["R02", "灣仔", "香港島"],
    ["R03", "東區", "香港島"],
    ["R04", "南區", "香港島"],
    ["R05", "油尖旺", "九龍"],
    ["R06", "深水埗", "九龍"],
    ["R07", "九龍城", "九龍"],
    ["R08", "觀塘", "九龍"],
    ["R09", "沙田", "新界"],
    ["R10", "荃灣", "新界"],
    ["R11", "屯門", "新界"],
    ["R12", "元朗", "新界"],
  ];

  const sales: (string | number)[][] = [["訂單編號", "訂單日期", "產品編號", "地區編號", "數量", "收入", "成本"]];
  const start = Date.UTC(2024, 0, 1);
  for (let i = 1; i <= 2000; i++) {
    const day = Math.floor(rnd() * 547); // 2024-01 ~ 2025-06
    const dt = new Date(start + day * 86400000);
    const p = pick(products);
    const r = pick(regions);
    const qty = 1 + Math.floor(rnd() * 5);
    const seasonal = 1 + 0.15 * Math.sin((dt.getUTCMonth() / 12) * Math.PI * 2);
    const price = Math.round((p[4] as number) * (0.9 + rnd() * 0.2) * seasonal);
    const cost = Math.round((p[5] as number) * (0.95 + rnd() * 0.1));
    sales.push([
      `SO-${String(i).padStart(5, "0")}`,
      excelSerial(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate()),
      p[0] as string,
      r[0],
      qty,
      price * qty,
      cost * qty,
    ]);
  }
  const prodSheet: (string | number)[][] = [["產品編號", "產品名稱", "類別", "品牌"]];
  for (const p of products) prodSheet.push([p[0], p[1], p[2], p[3]] as (string | number)[]);
  const regSheet: (string | number)[][] = [["地區編號", "地區", "區域"]];
  for (const r of regions) regSheet.push(r);

  const wsSales = XLSX.utils.aoa_to_sheet(sales);
  for (let r = 1; r < sales.length; r++) {
    const cell = wsSales[XLSX.utils.encode_cell({ r, c: 1 })];
    if (cell) cell.z = "yyyy-mm-dd";
  }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, wsSales, "銷售明細");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(prodSheet), "產品");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(regSheet), "地區");
  const out = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  return out;
}
