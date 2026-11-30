/**
 * ขั้นงานมาตรฐานของโปรเจกต์เครื่องจักร (จากแท็บ Remark2 ของชีต Project planning)
 * ใช้เป็น template ตอนสร้างโปรเจกต์ — ติ๊กเลือกขั้นที่ใช้ ระบบสร้าง task ตามลำดับ
 */
export const PROJECT_PHASES = [
  { code: "KC", label: "Kick off ลูกค้า" },
  { code: "KO", label: "Kick off ภายใน" },
  { code: "SC", label: "ส่ง Concept Design" },
  { code: "AC", label: "อนุมัติ Concept Design" },
  { code: "SA", label: "ส่ง Assembly Drawing" },
  { code: "AA", label: "อนุมัติ Assembly Drawing" },
  { code: "DD", label: "Detail Drawing" },
  { code: "PO", label: "PO" },
  { code: "PS", label: "สั่ง Part มาตรฐาน" },
  { code: "PL", label: "สั่ง Part Long lead time" },
  { code: "MP", label: "Part Making เข้าครบ (+QC)" },
  { code: "ST", label: "Part STD เข้าครบ" },
  { code: "AS", label: "ประกอบเสร็จ (Finish Assembly)" },
  { code: "WR", label: "Wiring" },
  { code: "PG", label: "Program" },
  { code: "TQ", label: "Testing & QA" },
  { code: "A0", label: "ลูกค้าตรวจความคืบหน้า" },
  { code: "A1", label: "Customer audit 1" },
  { code: "A2", label: "Customer audit 2" },
  { code: "DL", label: "Delivery ส่งมอบ" },
  { code: "IN", label: "Installation ติดตั้ง" },
] as const;

export type ProjectPhaseCode = (typeof PROJECT_PHASES)[number]["code"];

/** ขั้นที่เลือกไว้ล่วงหน้า (เลือก/เอาออกได้ในฟอร์ม) */
export const DEFAULT_PHASES: ProjectPhaseCode[] = PROJECT_PHASES.map((p) => p.code);

/** กรองให้เหลือเฉพาะรหัสที่รู้จัก และเรียงตามลำดับมาตรฐาน */
export function sanitizePhaseCodes(input: unknown): ProjectPhaseCode[] {
  if (!Array.isArray(input)) return [];
  const wanted = new Set(input.map((x) => String(x).toUpperCase()));
  return PROJECT_PHASES.filter((p) => wanted.has(p.code)).map((p) => p.code);
}

export function phaseTaskName(code: ProjectPhaseCode): string {
  const p = PROJECT_PHASES.find((x) => x.code === code);
  return p ? `${p.code} · ${p.label}` : code;
}
