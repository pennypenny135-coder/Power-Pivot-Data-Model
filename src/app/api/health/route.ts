// 呢個 app 係純前端：所有資料只喺瀏覽器處理，健康檢查唔需要任何資料庫。
export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({ ok: true, app: "excel-data-model-studio" });
}
