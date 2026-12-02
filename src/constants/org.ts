/**
 * ค่าคงที่ของผังองค์กร — ใช้ร่วมกันทั้ง server (orgService) และหน้าเว็บ
 */

export const ORG_NODE_TYPES = ["COMPANY", "DIVISION", "DEPARTMENT", "TEAM"] as const;
export type OrgNodeType = (typeof ORG_NODE_TYPES)[number];

export const ORG_NODE_LABEL: Record<OrgNodeType, string> = {
  COMPANY: "Company",
  DIVISION: "Division",
  DEPARTMENT: "Department",
  TEAM: "Team",
};

/** ลำดับชั้น: โหนดแม่ต้องอยู่ชั้นเดียวกันหรือสูงกว่า (เลขน้อยกว่า) — บริษัทอยู่บนสุดเสมอ */
export const ORG_NODE_RANK: Record<OrgNodeType, number> = { COMPANY: 0, DIVISION: 1, DEPARTMENT: 2, TEAM: 3 };

/** พนักงานและโปรเจกต์ผูกได้เฉพาะโหนดชนิดนี้ (บริษัท/ฝ่ายเป็นแค่กลุ่ม) */
export const ASSIGNABLE_NODE_TYPES: readonly OrgNodeType[] = ["DEPARTMENT", "TEAM"];

export const ORG_NAME_MAX = 120;
export const ORG_REASON_MAX = 1000;
/** จำนวนการเปลี่ยนแปลงสูงสุดต่อการบันทึกหนึ่งครั้ง */
export const ORG_MAX_OPS = 300;
/** ตำแหน่งบน canvas: ขอบเขตพิกัด และจำนวนกล่องสูงสุดต่อหนึ่ง op */
export const ORG_LAYOUT_LIMIT = 100_000;
export const ORG_MAX_POSITIONS = 1000;

export function isOrgNodeType(v: unknown): v is OrgNodeType {
  return typeof v === "string" && (ORG_NODE_TYPES as readonly string[]).includes(v);
}
