/**
 * ขั้นงานมาตรฐานของโปรเจกต์เครื่องจักร (จากแท็บ Remark2 ของชีต Project planning)
 * ใช้เป็น template ตอนสร้างโปรเจกต์ — ติ๊กเลือกขั้นที่ใช้ ระบบสร้าง task ตามลำดับ
 */
/** กลุ่มของขั้นงาน — ใช้แยกสีในหน้าเลือก template */
export const PHASE_GROUPS = {
  kickoff: { label: "เริ่มโปรเจกต์", chip: "border-sky-300 bg-sky-100 text-sky-800", dot: "bg-sky-500" },
  design: { label: "ออกแบบ", chip: "border-violet-300 bg-violet-100 text-violet-800", dot: "bg-violet-500" },
  purchase: { label: "จัดซื้อ/ชิ้นส่วน", chip: "border-amber-300 bg-amber-100 text-amber-800", dot: "bg-amber-500" },
  build: { label: "ประกอบ/ไฟฟ้า/โปรแกรม", chip: "border-blue-300 bg-blue-100 text-blue-800", dot: "bg-blue-500" },
  qa: { label: "ทดสอบ/ลูกค้าตรวจ", chip: "border-rose-300 bg-rose-100 text-rose-800", dot: "bg-rose-500" },
  handover: { label: "ส่งมอบ/ติดตั้ง", chip: "border-emerald-300 bg-emerald-100 text-emerald-800", dot: "bg-emerald-500" },
} as const;

export type PhaseGroup = keyof typeof PHASE_GROUPS;

export const PROJECT_PHASES = [
  { code: "KC", group: "kickoff", label: "Kick off ลูกค้า", meaning: "ประชุมเริ่มโปรเจกต์กับลูกค้า ยืนยันขอบเขตงานและกำหนดการ" },
  { code: "KO", group: "kickoff", label: "Kick off ภายใน", meaning: "ประชุมทีมภายใน แบ่งงาน ผู้รับผิดชอบ และแผนงาน" },
  { code: "SC", group: "design", label: "ส่ง Concept Design", meaning: "ส่งแนวคิดการออกแบบให้ลูกค้าพิจารณา" },
  { code: "AC", group: "design", label: "อนุมัติ Concept Design", meaning: "ลูกค้าอนุมัติแนวคิดการออกแบบ" },
  { code: "SA", group: "design", label: "ส่ง Assembly Drawing", meaning: "ส่งแบบประกอบให้ลูกค้าพิจารณา" },
  { code: "AA", group: "design", label: "อนุมัติ Assembly Drawing", meaning: "ลูกค้าอนุมัติแบบประกอบ" },
  { code: "DD", group: "design", label: "Detail Drawing", meaning: "เขียนแบบรายละเอียดชิ้นส่วนสำหรับผลิต" },
  { code: "PO", group: "purchase", label: "PO", meaning: "ได้รับใบสั่งซื้อ (Purchase Order) จากลูกค้า" },
  { code: "PS", group: "purchase", label: "สั่ง Part มาตรฐาน", meaning: "สั่งซื้อชิ้นส่วนมาตรฐาน" },
  { code: "PL", group: "purchase", label: "สั่ง Part Long lead time", meaning: "สั่งชิ้นส่วนที่ต้องรอนาน ควรสั่งให้เร็วที่สุด" },
  { code: "MP", group: "purchase", label: "Part Making เข้าครบ (+QC)", meaning: "ชิ้นส่วนที่สั่งผลิตเข้าครบและผ่าน QC" },
  { code: "ST", group: "purchase", label: "Part STD เข้าครบ", meaning: "ชิ้นส่วนมาตรฐานเข้าครบ" },
  { code: "AS", group: "build", label: "ประกอบเสร็จ (Finish Assembly)", meaning: "ประกอบเครื่องเสร็จ" },
  { code: "WR", group: "build", label: "Wiring", meaning: "เดินสายไฟและระบบควบคุม" },
  { code: "PG", group: "build", label: "Program", meaning: "เขียนและทดสอบโปรแกรม (PLC / HMI / Robot)" },
  { code: "TQ", group: "qa", label: "Testing & QA", meaning: "ทดสอบการทำงานและตรวจคุณภาพภายใน" },
  { code: "A0", group: "qa", label: "ลูกค้าตรวจความคืบหน้า", meaning: "ลูกค้าเข้าดูความคืบหน้าระหว่างสร้างเครื่อง" },
  { code: "A1", group: "qa", label: "Customer audit 1", meaning: "ลูกค้าตรวจรับครั้งที่ 1" },
  { code: "A2", group: "qa", label: "Customer audit 2", meaning: "ลูกค้าตรวจรับครั้งที่ 2 หลังแก้ไขตามข้อสังเกต" },
  { code: "DL", group: "handover", label: "Delivery ส่งมอบ", meaning: "ขนส่งเครื่องไปหน้างานลูกค้า" },
  { code: "IN", group: "handover", label: "Installation ติดตั้ง", meaning: "ติดตั้งและทดสอบที่หน้างานจนส่งมอบ" },
] as const satisfies readonly { code: string; group: PhaseGroup; label: string; meaning: string }[];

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
