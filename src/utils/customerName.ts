/**
 * ชื่อลูกค้า: normalize สำหรับกันชื่อซ้ำ และเลือกชื่อที่จะแสดง
 * "AMD solution co.,ltd" → "amd solution", "บริษัท วาเลโอ จำกัด (มหาชน)" → "วาเลโอ"
 */

// คำนำหน้า/ต่อท้ายชื่อบริษัทที่ไม่ใช้แยกลูกค้า (เรียงจากยาวไปสั้น)
const EN_SUFFIXES = [
  "public company limited",
  "company limited",
  "co ltd",
  "coltd",
  "limited",
  "corporation",
  "company",
  "corp",
  "ltd",
  "inc",
  "pcl",
  "plc",
  "llc",
  "gmbh",
  "co",
];
const TH_WORDS = ["บริษัท", "บจก", "บมจ", "หจก", "จำกัด", "มหาชน", "ห้างหุ้นส่วน"];

export function normalizeCustomerName(input: string | null | undefined): string {
  let s = String(input || "").normalize("NFKC").toLowerCase();
  // คำไทยต้อง normalize แบบเดียวกัน (NFKC แยก "ำ" เป็น 2 ตัวอักษร)
  for (const w of TH_WORDS) s = s.split(w.normalize("NFKC")).join(" ");
  // เครื่องหมายวรรคตอน → ช่องว่าง (เก็บตัวอักษร สระ/วรรณยุกต์ไทย และตัวเลข)
  s = s.replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").replace(/\s+/g, " ").trim();
  // ตัดคำต่อท้ายบริษัทภาษาอังกฤษซ้ำได้หลายชั้น เช่น "... co ltd"
  let changed = true;
  while (changed && s) {
    changed = false;
    for (const suf of EN_SUFFIXES) {
      if (s === suf) break;
      if (s.endsWith(" " + suf)) {
        s = s.slice(0, -(suf.length + 1)).trim();
        changed = true;
      }
    }
  }
  return s;
}

export type CustomerNames = {
  name_en?: string | null;
  name_th?: string | null;
  short_name_en?: string | null;
  short_name_th?: string | null;
};

/** ชื่อที่ใช้แสดงบนการ์ด/รายการ: ชื่อย่ออังกฤษ > ชื่ออังกฤษ > ชื่อย่อไทย > ชื่อไทย */
export function customerDisplayName(c: CustomerNames): string {
  return (
    c.short_name_en?.trim() ||
    c.name_en?.trim() ||
    c.short_name_th?.trim() ||
    c.name_th?.trim() ||
    ""
  );
}

/** คีย์กันซ้ำของลูกค้า: จากชื่ออังกฤษ ถ้าไม่มีใช้ชื่อไทย */
export function customerKey(c: CustomerNames): string {
  return normalizeCustomerName(c.name_en || c.name_th || c.short_name_en || c.short_name_th || "");
}

/** ค้นหา: ตรงกับชื่อใดชื่อหนึ่ง (เทียบแบบ normalize, ทุกคำต้องเจอ) */
export function customerMatches(c: CustomerNames, query: string): boolean {
  const q = normalizeCustomerName(query);
  if (!q) return true;
  const hay = [c.name_en, c.name_th, c.short_name_en, c.short_name_th]
    .map((x) => normalizeCustomerName(x))
    .join(" ");
  return q.split(" ").every((t) => hay.includes(t));
}
