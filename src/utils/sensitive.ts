/**
 * กรองข้อมูลลับก่อนบันทึกลง Log.details (pure)
 * เรียกจาก src/lib/logger.ts ทุกครั้ง — ห้ามมี token / password / cookie / secret / credential ลง DB
 *
 *  - key ที่ชื่อสื่อว่าเป็นความลับ → "[REDACTED]" (ทั้ง object ลูก)
 *  - ค่าข้อความที่หน้าตาเป็น JWT / Bearer token / รหัสเชื่อม LINE (LINK-xxxx) → ปิดบัง
 *  - จำกัดความลึก, จำนวนรายการใน array และความยาวข้อความ กัน log ใหญ่เกิน
 */

export const REDACTED = "[REDACTED]";

const SECRET_KEY =
  /(pass(word|wd)?|secret|token|cookie|authorization|auth_header|api[-_]?key|credential|code_verifier|signature|private[-_]?key|session[-_]?id|otp|pin)$/i;

const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/-]{16,}=*/gi;
const LINK_CODE = /\bLINK-[A-Z0-9]{6,16}\b/gi;
const GOOGLE_SECRET = /\bGOCSPX-[A-Za-z0-9_-]{10,}\b/g;

export const MASK_LIMITS = { depth: 6, arrayItems: 50, stringLength: 2000, keys: 100 } as const;

export function isSecretKey(key: string): boolean {
  return SECRET_KEY.test(key.trim());
}

export function maskString(s: string): string {
  let out = s
    .replace(JWT, REDACTED)
    .replace(BEARER, `Bearer ${REDACTED}`)
    .replace(GOOGLE_SECRET, REDACTED)
    .replace(LINK_CODE, "LINK-••••");
  if (out.length > MASK_LIMITS.stringLength) out = `${out.slice(0, MASK_LIMITS.stringLength)}…`;
  return out;
}

export function maskSensitive(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return maskString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (depth >= MASK_LIMITS.depth) return "[…]";
  if (Array.isArray(value)) {
    const items = value.slice(0, MASK_LIMITS.arrayItems).map((v) => maskSensitive(v, depth + 1));
    if (value.length > MASK_LIMITS.arrayItems) items.push(`…(+${value.length - MASK_LIMITS.arrayItems})`);
    return items;
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    const entries = Object.entries(value as Record<string, unknown>).slice(0, MASK_LIMITS.keys);
    for (const [k, v] of entries) {
      out[k] = isSecretKey(k) ? (v === null || v === undefined || v === "" ? v : REDACTED) : maskSensitive(v, depth + 1);
    }
    return out;
  }
  return String(value);
}
