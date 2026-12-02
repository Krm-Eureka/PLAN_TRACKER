/**
 * Cursor สำหรับ pagination แบบ keyset บน (created_at DESC, id DESC) — pure
 * ใช้ id (UUIDv7 เรียงตามเวลา) ตัดสินลำดับเมื่อ created_at เท่ากัน
 * cursor เป็น base64url ของ { t: ISO time, id } — ค่าที่ปลอม/เสีย → null (ถือว่าไม่มี cursor)
 */

export type TimeCursor = { t: string; id: string };

function toBase64Url(s: string): string {
  return Buffer.from(s, "utf8").toString("base64url");
}

export function encodeCursor(row: { created_at: Date | string; id: string }): string {
  const t = row.created_at instanceof Date ? row.created_at.toISOString() : new Date(row.created_at).toISOString();
  return toBase64Url(JSON.stringify({ t, id: row.id }));
}

export function decodeCursor(raw: string | null | undefined): TimeCursor | null {
  if (!raw || raw.length > 500) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as Partial<TimeCursor>;
    if (typeof parsed?.t !== "string" || typeof parsed?.id !== "string") return null;
    if (Number.isNaN(Date.parse(parsed.t)) || parsed.id.length === 0 || parsed.id.length > 100) return null;
    return { t: new Date(parsed.t).toISOString(), id: parsed.id };
  } catch {
    return null;
  }
}

/**
 * เงื่อนไข Prisma: แถวที่ "เก่ากว่า" cursor (หน้าถัดไปของรายการเรียงใหม่ → เก่า)
 */
export function olderThan(c: TimeCursor) {
  const t = new Date(c.t);
  return { OR: [{ created_at: { lt: t } }, { created_at: t, id: { lt: c.id } }] };
}

/**
 * เงื่อนไข Prisma: แถวที่ "ใหม่กว่า" cursor (live tail)
 */
export function newerThan(c: TimeCursor) {
  const t = new Date(c.t);
  return { OR: [{ created_at: { gt: t } }, { created_at: t, id: { gt: c.id } }] };
}
