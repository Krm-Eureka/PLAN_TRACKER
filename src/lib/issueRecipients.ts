/**
 * ใครคือ "หัวหน้า" ที่ต้องได้รับสรุป/แจ้งเตือนของปัญหาในแต่ละโปรเจกต์ (คำนวณล้วน — ทดสอบได้)
 *  - ผู้รับผิดชอบหลักทุกคนของโปรเจกต์
 *  - หัวหน้าแผนก: role ที่ view_scope = DEPT และแก้โปรเจกต์ได้ (DEPT/GLOBAL) ในแผนกของโปรเจกต์
 *  - ผู้บริหาร: role ที่ view_scope = GLOBAL → ได้ภาพรวมทุกโปรเจกต์
 */

export type RecipientUser = {
  id: string;
  deptCode: string; // ตัวเล็ก
  viewScope: string;
  projectEditScope: string;
  roleName?: string | null;
  email?: string | null;
};

export type RecipientProject = {
  id: string;
  managerIds: string[];
  deptCodes: string[];
  /** departments of people assigned to tasks in the project */
  memberDeptCodes?: string[];
};

export function isDeptHead(u: RecipientUser): boolean {
  return u.viewScope === "DEPT" && (u.projectEditScope === "DEPT" || u.projectEditScope === "GLOBAL");
}

/** โปรเจกต์ที่ผู้ใช้คนนี้ต้องได้รับสรุป (null = ทุกโปรเจกต์) */
export function projectsForRecipient(u: RecipientUser, projects: RecipientProject[]): Set<string> | null {
  if (u.viewScope === "GLOBAL") return null;
  const ids = new Set<string>();
  for (const p of projects) {
    if (p.managerIds.includes(u.id)) ids.add(p.id);
    else if (isDeptHead(u) && u.deptCode && p.deptCodes.map((d) => d.toLowerCase()).includes(u.deptCode)) ids.add(p.id);
  }
  return ids;
}

/** หัวหน้าของโปรเจกต์หนึ่ง (ใช้แจ้งเครื่องหยุดทันที) — ไม่รวมผู้บริหารระดับองค์กร */
export function headsOfProject(p: RecipientProject, users: RecipientUser[]): string[] {
  const depts = p.deptCodes.map((d) => d.toLowerCase());
  return users
    .filter((u) => p.managerIds.includes(u.id) || (isDeptHead(u) && u.deptCode && depts.includes(u.deptCode)))
    .map((u) => u.id);
}

/** Department manager: a "manager" role, or a role that sees and edits its own department */
export function isDepartmentManager(u: RecipientUser): boolean {
  return String(u.roleName || "").toLowerCase().includes("manager") || isDeptHead(u);
}

/** People who get the whole 19:00 digest while it is being tried out (comma-separated emails) */
export function digestTestEmails(): string[] {
  const raw = process.env.DIGEST_TEST_EMAILS ?? "witsarut@eurekaautomation.co.th";
  return raw.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
}

/** Trial mode: only test recipients get the digest (set DIGEST_TEST_ONLY=false to include managers) */
export function digestTestOnly(): boolean {
  return (process.env.DIGEST_TEST_ONLY ?? "true").toLowerCase() !== "false";
}

/**
 * 19:00 digest scope: department managers get issues of projects their department
 * owns or works on (members have tasks there); test recipients get everything.
 * Everyone else gets nothing (empty set). null = all projects.
 */
export function digestScope(
  u: RecipientUser,
  projects: RecipientProject[],
  testEmails: string[],
  testOnly = false
): Set<string> | null {
  if (u.email && testEmails.includes(u.email.toLowerCase())) return null;
  const ids = new Set<string>();
  if (testOnly) return ids;
  if (!isDepartmentManager(u) || !u.deptCode) return ids;
  for (const p of projects) {
    const depts = [...p.deptCodes, ...(p.memberDeptCodes || [])].map((d) => d.toLowerCase());
    if (depts.includes(u.deptCode)) ids.add(p.id);
  }
  return ids;
}
