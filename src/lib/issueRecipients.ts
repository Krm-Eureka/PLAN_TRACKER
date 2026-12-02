/**
 * ใครคือ "หัวหน้า" ที่ต้องได้รับสรุป/แจ้งเตือนของปัญหาในแต่ละโปรเจกต์ (คำนวณล้วน — ทดสอบได้)
 *  - ผู้รับผิดชอบหลักทุกคนของโปรเจกต์
 *  - หัวหน้าแผนก: role ที่ view_scope = DEPT และแก้โปรเจกต์ได้ (DEPT/GLOBAL) ในแผนกของโปรเจกต์
 *  - ผู้บริหาร: role ที่ view_scope = GLOBAL → ได้ภาพรวมทุกโปรเจกต์
 */
import { isActiveAccount, normalizeRole } from "@/lib/roles";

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
};

/**
 * ผู้ที่ส่งสรุป/แจ้งเตือนให้ได้:
 *  - เฉพาะบัญชีที่ใช้งานได้ (ไม่ใช่ pending) — คน offboard ต้องหยุดได้รับข้อมูลทันที
 *  - LINE ที่แอดมินระงับ → ถือว่าไม่มี LINE (ยังได้อีเมลตามสิทธิ์)
 */
export function notifiableUsers<
  U extends { id: string; role_system: string | null; line_account: { line_user_id: string; suspended_at: Date | null } | null }
>(users: U[]): U[] {
  return users
    .filter((u) => isActiveAccount(u.id, u.role_system))
    .map((u) => (u.line_account?.suspended_at ? { ...u, line_account: null } : u));
}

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

/**
 * หัวหน้าแผนกที่รับสรุป 19:00 ของแผนกตัวเอง:
 *  - ต้องเห็นโปรเจกต์ของแผนกบนเว็บได้ (viewScope DEPT หรือ GLOBAL) — สรุปต้องไม่กว้างกว่าสิทธิ์บนเว็บ
 *  - และเป็นหัวหน้าแผนก (isDeptHead) หรือ role ชื่อ "manager" ตรงตัว
 *    (ห้ามใช้ includes("manager") — "Project Manager" / "Non-manager" จะหลุดมาได้)
 */
export function isDepartmentManager(u: RecipientUser): boolean {
  if (u.viewScope !== "DEPT" && u.viewScope !== "GLOBAL") return false;
  return isDeptHead(u) || normalizeRole(u.roleName) === "manager";
}

/**
 * ผู้ทดสอบที่ได้สรุปทั้งหมดช่วงทดลอง (อีเมลคั่นด้วย comma ใน DIGEST_TEST_EMAILS)
 * ไม่มีค่าเริ่มต้น — ถ้าไม่ตั้ง env จะไม่มีใครได้สรุปทั้งบริษัท (เดิมเขียนอีเมลพนักงานตายตัวไว้ในโค้ด)
 */
export function digestTestEmails(): string[] {
  const raw = process.env.DIGEST_TEST_EMAILS ?? "";
  return raw.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
}

/** Trial mode: only test recipients get the digest (set DIGEST_TEST_ONLY=false to include managers) */
export function digestTestOnly(): boolean {
  return (process.env.DIGEST_TEST_ONLY ?? "true").toLowerCase() !== "false";
}

/**
 * ขอบเขตสรุป 19:00 — ใช้กติกาเดียวกับการเห็นโปรเจกต์บนเว็บ (computeProjectAccess แบบ DEPT):
 * หัวหน้าแผนกได้ปัญหาของโปรเจกต์ที่แผนกตัวเองเป็นเจ้าของ
 * (โปรเจกต์ที่ยังไม่มีแผนก ใช้แผนกของผู้รับผิดชอบหลัก — loadPeople เติมให้ใน deptCodes)
 * ไม่รวมโปรเจกต์แผนกอื่นที่ลูกทีมแค่มีงานอยู่ (บนเว็บหัวหน้าเปิดโปรเจกต์นั้นไม่ได้)
 * ผู้ทดสอบได้ทั้งหมด; คนอื่นไม่ได้ (เซตว่าง). null = ทุกโปรเจกต์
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
    if (p.deptCodes.map((d) => d.toLowerCase()).includes(u.deptCode)) ids.add(p.id);
  }
  return ids;
}
