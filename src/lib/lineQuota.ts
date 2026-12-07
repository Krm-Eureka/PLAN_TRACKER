import axios from "axios";

/**
 * โควต้าข้อความ push ของ LINE OA (อ่านอย่างเดียว)
 * - limit: โควต้าต่อเดือนของแพ็กเกจ (null = ไม่จำกัด)
 * - used: ใช้ไปแล้วเดือนนี้
 * การตอบกลับ (reply) ไม่นับโควต้า
 */
export type LineQuota = { limit: number | null; used: number; remaining: number | null };

export async function getLineQuota(): Promise<LineQuota | null> {
  const token = process.env.LINE_CHANNEL_ACCESS_TOKEN?.trim();
  if (!token) return null;
  const headers = { Authorization: `Bearer ${token}` };
  const [q, c] = await Promise.all([
    axios.get("https://api.line.me/v2/bot/message/quota", { headers, timeout: 8000 }),
    axios.get("https://api.line.me/v2/bot/message/quota/consumption", { headers, timeout: 8000 }),
  ]);
  const limit = q.data?.type === "limited" ? Number(q.data.value) : null;
  const used = Number(c.data?.totalUsage || 0);
  return { limit, used, remaining: limit === null ? null : Math.max(0, limit - used) };
}

/** สัดส่วนโควต้าที่สำรองไว้ให้เรื่องด่วน (เครื่องหยุด) — ค่าเริ่มต้น; ค่าจริงแอดมินตั้งได้ (quota.line_urgent_reserve_pct) */
export const URGENT_RESERVE_RATIO = 0.2;

/**
 * ส่งข้อความ push ได้ไหม
 * - urgent (เครื่องหยุด) ใช้โควต้าสำรองได้
 * - สรุปรายวันใช้ได้เฉพาะส่วนที่เกินโควต้าสำรอง
 */
export function canSpendQuota(quota: LineQuota | null, messages: number, urgent: boolean, reserveRatio = URGENT_RESERVE_RATIO): boolean {
  if (!quota) return false; // ตรวจโควต้าไม่ได้ → ไม่ส่ง (ใช้อีเมลแทน)
  if (quota.limit === null) return true;
  const reserve = urgent ? 0 : Math.ceil(quota.limit * reserveRatio);
  return (quota.remaining ?? 0) - reserve >= messages;
}
