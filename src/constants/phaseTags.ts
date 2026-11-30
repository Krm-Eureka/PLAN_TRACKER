/**
 * Tag ขั้นงาน (จากแท็บ Remark / Remark2 ของชีต Project planning)
 * ในชีตใช้วางบนช่องวันที่เพื่อบอกว่า "ขั้นนี้เกิดวันนี้" — ในระบบติดบน task ได้หลาย tag
 * เก็บใน Task.custom_data.phase_tags (string[]) ไม่ต้องเปลี่ยน schema
 *
 * รูปแบบ tag = รหัส + ตัวเลขต่อท้าย (ไม่บังคับ)
 *  - ทั่วไป ตัวเลข = รอบ เช่น MP2 = Part Making รอบที่ 2
 *  - V ตัวเลข = % ที่เก็บ Invoice เช่น V30 = เก็บ Invoice 30%
 *  - MN0 = ส่ง manual ฉบับแรก
 */

export const PHASE_TAG_GROUPS = {
  kickoff: { label: "Kick-off", chip: "border-sky-300 bg-sky-100 text-sky-800", dot: "bg-sky-500" },
  design: { label: "Design", chip: "border-violet-300 bg-violet-100 text-violet-800", dot: "bg-violet-500" },
  purchase: { label: "Purchasing & parts", chip: "border-amber-300 bg-amber-100 text-amber-800", dot: "bg-amber-500" },
  build: { label: "Build, wiring & program", chip: "border-blue-300 bg-blue-100 text-blue-800", dot: "bg-blue-500" },
  qa: { label: "Testing & customer audit", chip: "border-rose-300 bg-rose-100 text-rose-800", dot: "bg-rose-500" },
  handover: { label: "Delivery, install & service", chip: "border-emerald-300 bg-emerald-100 text-emerald-800", dot: "bg-emerald-500" },
  admin: { label: "Docs, billing & status", chip: "border-slate-300 bg-slate-100 text-slate-700", dot: "bg-slate-500" },
} as const;

export type PhaseTagGroup = keyof typeof PHASE_TAG_GROUPS;

type TagDef = { code: string; group: PhaseTagGroup; label: string; meaning: string };

export const PHASE_TAGS = [
  // เริ่มโปรเจกต์
  { code: "KC", group: "kickoff", label: "Kick off Customer", meaning: "Project kick-off meeting with the customer (KC1 = kick-off with a third party)" },
  { code: "KO", group: "kickoff", label: "Kick off Internal", meaning: "Internal kick-off meeting" },
  // ออกแบบ
  { code: "SD", group: "design", label: "Start Design", meaning: "Design starts" },
  { code: "SC", group: "design", label: "Sent Concept Design", meaning: "Concept design sent to the customer for review" },
  { code: "AC", group: "design", label: "Approve Concept Design", meaning: "Customer approves the concept design" },
  { code: "SA", group: "design", label: "Sent Assembly Drawing", meaning: "Assembly drawing sent to the customer for review" },
  { code: "AA", group: "design", label: "Approve Assembly Drawing", meaning: "Customer approves the assembly drawing" },
  { code: "DD", group: "design", label: "Detail Drawing", meaning: "Detail drawings of parts for manufacturing" },
  // จัดซื้อ/ชิ้นส่วน
  { code: "PR", group: "purchase", label: "PR", meaning: "Purchase request issued" },
  { code: "PO", group: "purchase", label: "PO", meaning: "Purchase order" },
  { code: "PS", group: "purchase", label: "Order std part", meaning: "Standard parts ordered" },
  { code: "PL", group: "purchase", label: "Order Long lead time", meaning: "Long-lead-time parts ordered" },
  { code: "OL", group: "purchase", label: "Order Long Lead Time", meaning: "Long-lead-time parts ordered (older code)" },
  { code: "MO", group: "purchase", label: "Order Long lead time", meaning: "Long-lead-time parts ordered (older code)" },
  { code: "PB", group: "purchase", label: "Order Main electric box", meaning: "Main electrical box ordered" },
  { code: "MP", group: "purchase", label: "Made parts received (+QC)", meaning: "All made-to-order parts received and passed QC" },
  { code: "ST", group: "purchase", label: "Standard parts received", meaning: "All standard parts received" },
  // ประกอบ/ไฟฟ้า/โปรแกรม
  { code: "AS", group: "build", label: "Finish Assembly", meaning: "Machine assembly finished" },
  { code: "BX", group: "build", label: "Electrical cabinet", meaning: "Electrical cabinet work" },
  { code: "WC", group: "build", label: "Wiring Control panel", meaning: "Control panel wiring" },
  { code: "WR", group: "build", label: "Wiring", meaning: "Machine wiring" },
  { code: "WB", group: "build", label: "Wiring with box", meaning: "Wiring including the cabinet" },
  { code: "PG", group: "build", label: "Program", meaning: "Programming and program testing" },
  { code: "BT", group: "build", label: "Make top of bowl", meaning: "Build the top of the bowl" },
  { code: "MB", group: "build", label: "Modify Bowl", meaning: "Bowl modification" },
  { code: "PT", group: "build", label: "Painting", meaning: "Painting" },
  // ทดสอบ/ลูกค้าตรวจ
  { code: "TQ", group: "qa", label: "Testing & QA", meaning: "Functional testing and internal QA" },
  { code: "A0", group: "qa", label: "Customer Progress check / Third party audit", meaning: "Customer or third party checks progress" },
  { code: "A1", group: "qa", label: "Customer audit 1", meaning: "First customer audit" },
  { code: "A2", group: "qa", label: "Customer audit 2", meaning: "Second customer audit" },
  // ส่งมอบ/ติดตั้ง/บริการ
  { code: "PK", group: "handover", label: "Packing", meaning: "Machine packed for shipping" },
  { code: "DL", group: "handover", label: "Delivery", meaning: "Machine delivered to the customer site" },
  { code: "DC", group: "handover", label: "Delivery and commissioning", meaning: "Delivery and commissioning" },
  { code: "IN", group: "handover", label: "Installation", meaning: "On-site installation (in the sheet, IN2 was also used for fixing comments)" },
  { code: "SE", group: "handover", label: "Setup", meaning: "On-site setup" },
  { code: "CO", group: "handover", label: "Commission complete", meaning: "Commissioning complete" },
  { code: "MM", group: "handover", label: "Machine brought back", meaning: "Customer machine brought back to our workshop" },
  { code: "SV", group: "handover", label: "Service", meaning: "After-delivery service" },
  // เอกสาร/การเงิน/สถานะ
  { code: "V", group: "admin", label: "Invoice billing", meaning: "The number is the percent billed, e.g. V30 = bill 30%" },
  { code: "MN", group: "admin", label: "Manual sent", meaning: "Manual delivered (MN0 = first version)" },
  { code: "CT", group: "admin", label: "Customer visit / PU coating", meaning: "The sheet uses this code for two things: customer visit and PU coating" },
  { code: "DY", group: "admin", label: "Delayed, not settled", meaning: "Delayed; the plan is not settled yet" },
] as const satisfies readonly TagDef[];

export type PhaseTagCode = (typeof PHASE_TAGS)[number]["code"];

/** 21 ขั้นหลักจาก Remark2 — แสดงก่อนในตัวเลือก */
export const CORE_PHASE_CODES: readonly PhaseTagCode[] = [
  "KC", "KO", "SC", "AC", "SA", "AA", "DD", "PO", "PS", "PL", "MP", "ST",
  "AS", "WR", "PG", "TQ", "A0", "A1", "A2", "DL", "IN",
];

const BY_CODE = new Map<string, TagDef>(PHASE_TAGS.map((t) => [t.code, t]));
// รหัสยาวก่อน (A1 ต้องจับก่อน A + 1 / V)
const CODES_LONGEST_FIRST = [...BY_CODE.keys()].sort((a, b) => b.length - a.length);

export const MAX_TAGS_PER_TASK = 10;

export type ParsedPhaseTag = { tag: string; code: PhaseTagCode; suffix: string; def: TagDef };

/** แยก "MP2" → { code: "MP", suffix: "2" }; คืน null ถ้าไม่รู้จัก */
export function parsePhaseTag(raw: unknown): ParsedPhaseTag | null {
  const s = String(raw ?? "").trim().toUpperCase().replace(/\s+/g, "");
  if (!s) return null;
  for (const code of CODES_LONGEST_FIRST) {
    if (!s.startsWith(code)) continue;
    const suffix = s.slice(code.length);
    const maxDigits = code === "V" ? 3 : 2;
    if (suffix === "" || new RegExp(`^\\d{1,${maxDigits}}$`).test(suffix)) {
      if (code === "V" && suffix !== "" && Number(suffix) > 100) return null;
      return { tag: code + suffix, code: code as PhaseTagCode, suffix, def: BY_CODE.get(code)! };
    }
  }
  return null;
}

/** คำอธิบายเต็มของ tag (ใช้เป็น tooltip) */
export function describePhaseTag(raw: unknown): { title: string; detail: string; group: PhaseTagGroup } | null {
  const p = parsePhaseTag(raw);
  if (!p) return null;
  let extra = "";
  if (p.suffix) {
    if (p.code === "V") extra = ` ${p.suffix}%`;
    else if (p.code === "MN" && p.suffix === "0") extra = " (first version)";
    else extra = ` — round ${Number(p.suffix)}`;
  }
  return { title: `${p.tag} · ${p.def.label}${extra}`, detail: p.def.meaning, group: p.def.group };
}

/** รับ array หรือข้อความคั่น , → tag ที่รู้จัก ไม่ซ้ำ ไม่เกิน MAX_TAGS_PER_TASK */
export function sanitizePhaseTags(input: unknown): string[] {
  const arr = Array.isArray(input) ? input : String(input ?? "").split(/[,\s]+/);
  const out: string[] = [];
  for (const x of arr) {
    const p = parsePhaseTag(x);
    if (p && !out.includes(p.tag)) out.push(p.tag);
    if (out.length >= MAX_TAGS_PER_TASK) break;
  }
  return out;
}

/**
 * อ่าน tag ของ task จาก custom_data.phase_tags
 * task ที่สร้างจาก template เดิมเก็บไว้ที่ custom_data.phase (รหัสเดียว) → อ่านให้ด้วย
 */
export function phaseTagsOf(customData: unknown): string[] {
  if (!customData || typeof customData !== "object" || Array.isArray(customData)) return [];
  const cd = customData as Record<string, unknown>;
  if (Array.isArray(cd.phase_tags)) return sanitizePhaseTags(cd.phase_tags);
  if (typeof cd.phase === "string") return sanitizePhaseTags([cd.phase]);
  return [];
}
