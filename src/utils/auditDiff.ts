/**
 * มาตรฐาน Log.details (Audit Trail) — pure functions ไม่มี DB/side effect
 *
 * รูปแบบใหม่ (v2):
 *   { v: 2, before: {...}, after: {...}, changed_fields: ["status"], reason: "...", meta: {...} }
 * รูปแบบเดิม (log ที่บันทึกก่อนหน้านี้ — ห้ามแก้ เพราะ log เป็น append-only):
 *   { status: { from: "To Do", to: "Done" }, note: "..." }
 * ตัวอ่าน (readAuditDetails) รองรับทั้งสองแบบ
 */

export type AuditDetailsV2 = {
  v: 2;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  changed_fields?: string[];
  reason?: string;
  meta?: Record<string, unknown>;
};

export type AuditChange = { field: string; before: unknown; after: unknown };

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date);

/** เทียบค่าแบบ deep (ลำดับ key ของ object ไม่มีผล) */
function stableStringify(v: unknown): string {
  if (v instanceof Date) return JSON.stringify(v.toISOString());
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
  if (isPlainObject(v)) {
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify(v[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}

export function sameValue(a: unknown, b: unknown): boolean {
  return stableStringify(a ?? null) === stableStringify(b ?? null);
}

/**
 * ค่าก่อน/หลังเฉพาะฟิลด์ที่เปลี่ยนจริง
 * keys = ฟิลด์ที่สนใจ (ไม่ส่ง = ทุก key ของ after); ฟิลด์ที่ after เป็น undefined = ไม่ได้แก้ → ข้าม
 */
export function buildChange(
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown> | null | undefined,
  keys?: string[]
): { before: Record<string, unknown>; after: Record<string, unknown>; changed_fields: string[] } {
  const b = before ?? {};
  const a = after ?? {};
  const fields = keys ?? Object.keys(a);
  const out = { before: {} as Record<string, unknown>, after: {} as Record<string, unknown>, changed_fields: [] as string[] };
  for (const k of fields) {
    if (!(k in a) || a[k] === undefined) continue;
    if (sameValue(b[k], a[k])) continue;
    out.before[k] = b[k] ?? null;
    out.after[k] = a[k] ?? null;
    out.changed_fields.push(k);
  }
  return out;
}

const isLegacyChange = (v: unknown): v is { from: unknown; to: unknown } =>
  isPlainObject(v) && "from" in v && "to" in v && Object.keys(v).length === 2;

/**
 * แปลง details ที่ผู้เรียก audit() ส่งมา → รูปแบบ v2
 *  - ถ้าเป็น v2 อยู่แล้ว: ใช้ตามเดิม (เติม reason ถ้าส่งมาแยก)
 *  - รูปแบบเดิม { field: {from,to} } → before/after/changed_fields ส่วน key อื่น → meta
 * คืน null ถ้าไม่มีอะไรให้เก็บ
 */
export function normalizeAuditDetails(
  details: Record<string, unknown> | null | undefined,
  reason?: string | null
): AuditDetailsV2 | null {
  const r = typeof reason === "string" && reason.trim() ? reason.trim().slice(0, 1000) : undefined;
  if (details && (details as { v?: unknown }).v === 2) {
    const d = details as AuditDetailsV2;
    return { ...d, ...(r ? { reason: r } : {}) };
  }
  const out: AuditDetailsV2 = { v: 2 };
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  const changed: string[] = [];
  const meta: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(details ?? {})) {
    if (v === undefined) continue;
    if (k === "reason" && typeof v === "string" && !r) {
      out.reason = v.slice(0, 1000);
    } else if (isLegacyChange(v)) {
      before[k] = v.from ?? null;
      after[k] = v.to ?? null;
      changed.push(k);
    } else {
      meta[k] = v;
    }
  }
  if (changed.length) {
    out.before = before;
    out.after = after;
    out.changed_fields = changed;
  }
  if (Object.keys(meta).length) out.meta = meta;
  if (r) out.reason = r;
  return Object.keys(out).length > 1 ? out : null;
}

/** อ่าน details (v2 หรือแบบเดิม) สำหรับแสดงผล — ใช้ใน DiffViewer / export */
export function readAuditDetails(raw: unknown): { changes: AuditChange[]; reason?: string; meta: Record<string, unknown> } {
  if (!isPlainObject(raw)) return { changes: [], meta: raw == null ? {} : { value: raw } };
  if (raw.v === 2) {
    const d = raw as AuditDetailsV2;
    const fields = d.changed_fields ?? Object.keys({ ...(d.before ?? {}), ...(d.after ?? {}) });
    return {
      changes: fields.map((f) => ({ field: f, before: d.before?.[f] ?? null, after: d.after?.[f] ?? null })),
      reason: d.reason,
      meta: d.meta ?? {},
    };
  }
  const legacy = normalizeAuditDetails(raw);
  return legacy ? readAuditDetails(legacy) : { changes: [], meta: {} };
}
