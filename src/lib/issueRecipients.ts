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
};

export type RecipientProject = { id: string; managerIds: string[]; deptCodes: string[] };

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
