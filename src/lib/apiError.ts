/**
 * ข้อความ error ที่ปลอดภัยสำหรับส่งกลับ client
 * - error จาก Prisma/ฐานข้อมูล: ซ่อนรายละเอียด (อาจเผยชื่อตาราง/คอลัมน์/query) → ใช้ fallback
 * - error อื่นที่โค้ดเรา throw เอง: ส่งข้อความเดิม (UI ใช้แสดงผล)
 * รายละเอียดเต็มยังอยู่ใน console.error ฝั่ง server ตามเดิม
 */
export function safeErrorMessage(error: unknown, fallback = "Internal Server Error"): string {
  if (!error || typeof error !== "object") return fallback;
  const e = error as { name?: string; code?: unknown; message?: unknown; clientVersion?: unknown };

  const isDbError =
    (typeof e.name === "string" && e.name.startsWith("Prisma")) ||
    e.clientVersion !== undefined ||
    (typeof e.code === "string" && /^(P\d{4}|[0-9A-Z]{5}|ECONNREFUSED|ETIMEDOUT)$/.test(e.code));

  if (isDbError) return fallback;
  return typeof e.message === "string" && e.message ? e.message : fallback;
}

/**
 * error จาก unique constraint (Prisma P2002) — คืนข้อความที่มีชื่อฟิลด์/constraint ที่ชน หรือ null ถ้าไม่ใช่
 * ใช้ตอบ 409 พร้อมข้อความที่ผู้ใช้เข้าใจ เมื่อสองคนสร้างของซ้ำพร้อมกัน (เดิมได้ 500 ทั่วไป)
 *
 * Prisma + driver adapter (pg) ไม่ได้ใส่ meta.target เสมอ บางครั้งอยู่ใน meta.driverAdapterError
 * จึงรวม meta ทั้งก้อน + message ไว้ให้ค้นชื่อฟิลด์ได้
 */
export function uniqueViolationField(error: unknown): string | null {
  const e = error as { code?: string; meta?: unknown; message?: unknown } | null;
  if (!e || e.code !== "P2002") return null;
  const meta = e.meta as { target?: unknown } | undefined;
  const target = Array.isArray(meta?.target) ? meta!.target.join(",") : String(meta?.target ?? "");
  let metaText = "";
  try {
    metaText = JSON.stringify(e.meta ?? {});
  } catch {
    metaText = "";
  }
  return [target, metaText, typeof e.message === "string" ? e.message : ""].join(" ").trim() || "unique";
}
