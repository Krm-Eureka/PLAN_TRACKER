/** ข้อความ error จาก API (axios) ที่แสดงให้ผู้ใช้ได้ — ไม่มีก็ใช้ข้อความสำรอง */
export function apiErrorMessage(e: unknown, fallback: string): string {
  const err = e as { response?: { data?: { message?: unknown } } };
  const m = err.response?.data?.message;
  return typeof m === "string" && m ? m : fallback;
}
