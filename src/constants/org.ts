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

/**
 * ผังบุคลากร 4 ระดับ (User.org_rank) — ใช้แสดงสายบังคับบัญชาเท่านั้น ไม่เกี่ยวกับสิทธิ์ (role_system)
 * ลำดับ: เลขน้อย = ระดับสูง; หัวหน้าต้องระดับสูงกว่าลูกน้องเสมอ (ข้ามระดับได้)
 */
export const ORG_RANKS = ["MANAGER", "ASST_MANAGER", "TEAM_LEADER", "MEMBER"] as const;
export type OrgRank = (typeof ORG_RANKS)[number];
export const ORG_RANK_ORDER: Record<OrgRank, number> = { MANAGER: 0, ASST_MANAGER: 1, TEAM_LEADER: 2, MEMBER: 3 };
export const ORG_RANK_LABEL: Record<OrgRank, string> = {
  MANAGER: "Manager",
  ASST_MANAGER: "Asst. Manager",
  TEAM_LEADER: "Team Leader",
  MEMBER: "Member",
};
export const ORG_RANK_LABEL_TH: Record<OrgRank, string> = {
  MANAGER: "ผู้จัดการ",
  ASST_MANAGER: "ผู้ช่วยผู้จัดการ",
  TEAM_LEADER: "หัวหน้าทีม",
  MEMBER: "สมาชิก",
};
/** ป้ายสั้นบนการ์ดแผนก เช่น "Asst 1 · TL 3 · Member 12" */
export const ORG_RANK_SHORT: Record<OrgRank, string> = { MANAGER: "Mgr", ASST_MANAGER: "Asst", TEAM_LEADER: "TL", MEMBER: "Member" };
export const DEFAULT_ORG_RANK: OrgRank = "MEMBER";
/** สีการ์ดแคปซูลตามระดับ (ผังบุคลากร) — Member ใช้พื้นขาว + สีของผู้ใช้ที่ Avatar */
export const ORG_RANK_STYLE: Record<OrgRank, { bg: string; text: string; badge: string }> = {
  MANAGER: { bg: "#1E3A8A", text: "#FFFFFF", badge: "MANAGER" },
  ASST_MANAGER: { bg: "#5B5EA6", text: "#FFFFFF", badge: "ASST. MANAGER" },
  TEAM_LEADER: { bg: "#3B6978", text: "#FFFFFF", badge: "TEAM LEADER" },
  MEMBER: { bg: "#FFFFFF", text: "#0F172A", badge: "MEMBER" },
};

export function isOrgRank(v: unknown): v is OrgRank {
  return typeof v === "string" && (ORG_RANKS as readonly string[]).includes(v);
}

export function isOrgNodeType(v: unknown): v is OrgNodeType {
  return typeof v === "string" && (ORG_NODE_TYPES as readonly string[]).includes(v);
}
