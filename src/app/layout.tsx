import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Excel Data Model Studio｜平民化 Power Pivot",
  description: "上載 Excel，建立多表關係，跨表製作互動報表。所有資料只喺瀏覽器處理，唔會上傳。",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-HK">
      <body className="bg-slate-900 text-slate-100 antialiased">{children}</body>
    </html>
  );
}
