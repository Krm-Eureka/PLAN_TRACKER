/**
 * แบ่งหน้าแบบมาตรฐานสำหรับ API ที่คืนรายการ
 * - page เริ่มที่ 1, limit ถูกจำกัดด้วย maxLimit เสมอ (กันดึงข้อมูลทีละมาก ๆ)
 * - ค่าที่ไม่ใช่ตัวเลข/ติดลบ จะกลับไปใช้ค่าเริ่มต้น
 */
export type Paging = { page: number; limit: number; skip: number };

export function parsePaging(
  sp: URLSearchParams,
  opts: { defaultLimit: number; maxLimit: number }
): Paging {
  const rawPage = Number.parseInt(sp.get("page") || "", 10);
  const rawLimit = Number.parseInt(sp.get("limit") || "", 10);
  const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
  const wanted = Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : opts.defaultLimit;
  const limit = Math.min(wanted, opts.maxLimit);
  return { page, limit, skip: (page - 1) * limit };
}

export function pageMeta(total: number, p: Paging) {
  return {
    total,
    page: p.page,
    limit: p.limit,
    totalPages: Math.max(1, Math.ceil(total / p.limit)),
  };
}

/** เลขหน้าจาก query (?page=) ของหน้าเว็บ — ค่าว่าง/0/ติดลบ/ตัวอักษร → 1 (เดิมได้ NaN หรือ offset ติดลบ) */
export function pageParam(v: unknown): number {
  const raw = Array.isArray(v) ? v[0] : v;
  return Math.max(1, Number.parseInt(String(raw ?? "1"), 10) || 1);
}
