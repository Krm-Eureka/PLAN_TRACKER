/**
 * รหัสโปรเจกต์ = ปี (2 หลัก) + รหัสประเภท (ตัวอักษร 1–4 ตัว) + เลขที่ (อย่างน้อย 3 หลัก)
 * ต่อท้ายด้วย "-เลขย่อย" ได้ถ้ามี
 * เช่น ปี 26, ประเภท M, เลข 30 หรือ 00030 → 26M030 · มีเลขย่อย 1 → 26M030-1 · 1.2 → 26M030-1.2
 */

export type ProjectCodeParts = { year: string; type: string; no: number; sub: string };

const CODE_RE = /^(\d{2})-?([A-Z]{1,4})-?(\d{1,5})(?:-(\d{1,3}(?:\.\d{1,3})?))?$/;
const SUB_RE = /^\d{1,3}(?:\.\d{1,3})?$/;

/** ตัด 0 นำหน้า แล้วเติมให้ครบ 3 หลัก (เลขเกิน 999 ใช้ตามจริง) */
export function formatProjectNumber(no: number): string {
  return String(Math.trunc(no)).padStart(3, "0");
}

/** เลขย่อย: ตัด 0 นำหน้าแต่ละส่วน "01.02" → "1.2" ("" = ไม่มีเลขย่อย, null = รูปแบบผิด) */
function normalizeSub(sub: string | undefined | null): string | null {
  const s = String(sub ?? "").trim();
  if (!s) return "";
  if (!SUB_RE.test(s)) return null;
  return s
    .split(".")
    .map((part) => String(Number(part)))
    .join(".");
}

export function buildProjectCode(
  year: string,
  type: string,
  no: string | number,
  sub?: string
): string | null {
  const y = String(year || "").trim();
  const t = String(type || "").trim().toUpperCase();
  const n = Number(String(no ?? "").trim());
  const s = normalizeSub(sub);
  if (!/^\d{2}$/.test(y)) return null;
  if (!/^[A-Z]{1,4}$/.test(t)) return null;
  if (!Number.isInteger(n) || n < 1 || n > 99999) return null;
  if (s === null) return null;
  return `${y}${t}${formatProjectNumber(n)}${s ? `-${s}` : ""}`;
}

/** แยกรหัสเป็นส่วนๆ (รับตัวเล็ก/ช่องว่าง เช่น "26 m 30-1", "26-M-00030") คืน null ถ้าไม่ตรงรูปแบบ */
export function parseProjectCode(code: string): ProjectCodeParts | null {
  const compact = String(code || "").toUpperCase().replace(/[\s_]+/g, "");
  const m = compact.match(CODE_RE);
  if (!m) return null;
  const no = Number(m[3]);
  if (no < 1) return null;
  return { year: m[1], type: m[2], no, sub: m[4] || "" };
}

/** ทำให้เป็นรูปแบบมาตรฐาน: "26 m 30" → "26M030", "26-M030-01" → "26M030-1" (null ถ้าไม่ตรงรูปแบบ) */
export function normalizeNewProjectCode(code: string): string | null {
  const p = parseProjectCode(code);
  return p ? buildProjectCode(p.year, p.type, p.no, p.sub) : null;
}

/** เลขที่ถัดไปของ ปี+ประเภท จากรหัสที่มีอยู่ (ไม่นับเลขย่อย) */
export function nextProjectNumber(existingCodes: string[], year: string, type: string): number {
  const t = type.toUpperCase();
  let max = 0;
  for (const c of existingCodes) {
    const p = parseProjectCode(c);
    if (p && p.year === year && p.type === t && p.no > max) max = p.no;
  }
  return max + 1;
}

/** รหัสประเภทที่เคยใช้ เรียงตามจำนวนที่ใช้มากสุด */
export function knownProjectTypes(existingCodes: string[]): string[] {
  const count = new Map<string, number>();
  for (const c of existingCodes) {
    const p = parseProjectCode(c);
    if (p) count.set(p.type, (count.get(p.type) || 0) + 1);
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => t);
}

/**
 * Comparison key for matching typed codes to stored ones (not for storage):
 * case-insensitive, ignores spaces, leading zeros and the dash after the year.
 * "26La0000004" / "26la004" / "26LA004" → "26LA4"; "26-J001" → "26J1"; "25M00025-2" → "25M25-2"
 */
export function projectCodeKey(code: string): string {
  const s = String(code || "")
    .toUpperCase()
    .replace(/[\s_]+/g, "")
    .replace(/^(\d{2})-(?=[A-Z])/, "$1");
  const [main, ...rest] = s.split("-");
  const head = main.replace(/(\D)0+(?=\d)/g, "$1");
  const sub = rest.join("-").replace(/^0+(?=\d)/, "");
  return sub ? `${head}-${sub}` : head;
}
