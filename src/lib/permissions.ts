import { IS_TEST_MODE } from "@/lib/testMode";
import { PENDING_ROLE, isActiveAccount, isAdminRole } from "@/lib/roles";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/app/api/auth/[...nextauth]/route";
import { prisma } from "@/lib/prisma";
import {
  computeProjectAccess,
  departmentScopeCodes,
  hasProjectAccess,
  resolveDepartmentCodes,
  type ProjectAccess,
} from "@/lib/projectAccessCore";
import { assignedToUserWhere } from "@/lib/taskAssignees";
import type { Role } from "@prisma/client";

export interface SessionContext {
  id: string;
  token: string;
  email: string;
  name_en?: string;
  name_th?: string;
  department: string;
  role_system: string;
  isAdmin: boolean;
}

/**
 * Get the current session with department info.
 * Returns null if unauthenticated.
 */
export async function getSessionContext(): Promise<SessionContext | null> {
  const session = await getServerSession(authOptions);
  
  if (IS_TEST_MODE) {
    return {
      id: "test-admin-id",
      token: "test-token",
      email: "admin@test.com",
      name_en: "Test Admin",
      name_th: "เทส แอดมิน",
      department: "dept-1",
      role_system: "Super Admin",
      isAdmin: true,
    };
  }

  // Only require a valid session with user email — accessToken may be absent
  // if the Google token expired but the NextAuth session (JWT) is still valid
  if (!session?.user?.email) return null;
  // หมดอายุ 12 ชม. หลัง login หรือ Google ต้องอนุญาตใหม่ → ถือว่ายังไม่ได้ login
  const sessErr = (session as { error?: string }).error;
  if (sessErr === "SessionExpired" || sessErr === "GoogleReconnectRequired") return null;

  const token = (session as { accessToken?: string })?.accessToken || "";

  // role/แผนกใน JWT รีเฟรชทุก 5 นาที — อ่านจาก DB ทุก request เพื่อให้การลดสิทธิ์/ลบผู้ใช้มีผลทันที
  // ถ้า DB ล่ม ใช้ค่าจาก JWT ไปก่อน (request อื่นที่ต้องใช้ DB ก็จะล้มอยู่แล้ว)
  let fresh: Awaited<ReturnType<typeof loadUserForSession>> | undefined;
  try {
    fresh = await loadUserForSession(session.user.email);
  } catch (e) {
    console.error("getSessionContext: failed to load user from DB", e);
  }

  if (fresh === null) {
    // ไม่มีบัญชีในระบบ (ยังไม่ลงทะเบียน หรือถูกลบ) → ไม่มีสิทธิ์ และไม่ส่ง Google token ต่อ
    return {
      id: "",
      token: "",
      email: session.user.email,
      name_en: session.user.name || "",
      name_th: "",
      department: "",
      role_system: PENDING_ROLE,
      isAdmin: false,
    };
  }

  const role = fresh ? fresh.role_system || "member" : session.role_system || PENDING_ROLE;
  const id = fresh?.id || session.id || "";
  return {
    id,
    // บัญชีที่ยังไม่ active ไม่ได้ Google token (กันเรียก Gmail/Chat/Calendar แทนผู้ใช้)
    token: isActiveAccount(id, role) ? token : "",
    email: session.user.email,
    name_en: fresh?.name_en || session.name_en || session.user.name || "",
    name_th: fresh?.name_th || session.name_th || "",
    department: (fresh ? fresh.department_id : session.department) || "",
    role_system: role,
    isAdmin: isAdminRole(role),
  };
}

/** แถวผู้ใช้ที่ใช้สร้าง SessionContext (null = ไม่มีบัญชีในระบบ) */
async function loadUserForSession(email: string) {
  return prisma.user.findUnique({
    where: { email: email.toLowerCase() },
    select: { id: true, role_system: true, department_id: true, name_en: true, name_th: true },
  });
}

/** SessionContext ของผู้ใช้คนอื่น (ใช้ตรวจสิทธิ์แทนเขา เช่น ก่อนส่งแจ้งเตือน) */
export function sessionContextForUser(user: {
  id: string;
  email: string;
  name_en?: string | null;
  name_th?: string | null;
  department_id?: string | null;
  role_system?: string | null;
}): SessionContext {
  const role = user.role_system || "member";
  return {
    id: user.id,
    token: "",
    email: user.email,
    name_en: user.name_en || "",
    name_th: user.name_th || "",
    department: user.department_id || "",
    role_system: role,
    isAdmin: isAdminRole(role),
  };
}

/** บัญชีนี้ใช้งานได้หรือยัง (มีแถวใน User และไม่ใช่ pending) */
export function isActiveContext(ctx: SessionContext | null | undefined): ctx is SessionContext {
  return !!ctx && isActiveAccount(ctx.id, ctx.role_system);
}

// Short-term in-memory cache to prevent redundant DB roundtrips on permission checks (30s TTL)
let rolesCache: { data: Role[]; timestamp: number } | null = null;
let usersLightCache: { data: UserLight[]; timestamp: number } | null = null;
let deptsLightCache: { data: DeptLight[]; timestamp: number } | null = null;

/** ข้อมูลโปรเจกต์ขั้นต่ำที่ใช้ตรวจสิทธิ์ (รับได้ทั้งแถว Prisma และ object ที่ serialize แล้ว) */
export type ProjectPermissionInput = {
  id?: string | null;
  manager_id?: string | null;
  department?: string | null;
  managers?: { user_id: string }[];
  departments?: { department_id: string }[];
  /** ข้อมูลเก่า: เก็บผู้รับผิดชอบเป็นอีเมล */
  manager?: unknown;
  manager_email?: unknown;
};
/** ข้อมูลงานขั้นต่ำที่ใช้ตรวจสิทธิ์ */
export type TaskPermissionInput = { assignee_id?: string | null; assignee_email?: string | null };

const PERM_CACHE_TTL_MS = 30 * 1000;

async function getCachedRoles() {
  const now = Date.now();
  if (rolesCache && (now - rolesCache.timestamp < PERM_CACHE_TTL_MS)) {
    return rolesCache.data;
  }
  try {
    const roles = await prisma.role.findMany();
    rolesCache = { data: roles, timestamp: now };
    return roles;
  } catch (e) {
    console.error("Failed to fetch roles from DB:", e);
    return rolesCache?.data || [];
  }
}

async function getCachedUsersLight() {
  const now = Date.now();
  if (usersLightCache && (now - usersLightCache.timestamp < PERM_CACHE_TTL_MS)) {
    return usersLightCache.data;
  }
  try {
    const users = await prisma.user.findMany({ select: { id: true, email: true, department_id: true, emp_id: true } });
    usersLightCache = { data: users, timestamp: now };
    return users;
  } catch (e) {
    console.error("Failed to fetch users from DB:", e);
    return usersLightCache?.data || [];
  }
}

async function getCachedDeptsLight() {
  const now = Date.now();
  if (deptsLightCache && (now - deptsLightCache.timestamp < PERM_CACHE_TTL_MS)) {
    return deptsLightCache.data;
  }
  try {
    const depts = await prisma.department.findMany({ select: { id: true, department_id: true, name: true, parent_department_id: true } });
    deptsLightCache = { data: depts, timestamp: now };
    return depts;
  } catch (e) {
    console.error("Failed to fetch departments from DB:", e);
    return deptsLightCache?.data || [];
  }
}

export type RbacScope = "GLOBAL" | "DEPT" | "OWNED" | "NONE";

export interface RolePermissions {
  viewScope: RbacScope;
  projectEditScope: RbacScope;
  taskEditScope: RbacScope;
  userManageScope: RbacScope;
}

/**
 * Fetch and evaluate role permissions from the Database
 */
export async function getRolePermissions(ctx: SessionContext): Promise<RolePermissions> {
  const defaultPerms: RolePermissions = {
    viewScope: "NONE",
    projectEditScope: "NONE",
    taskEditScope: "NONE",
    userManageScope: "NONE",
  };

  if (!ctx.role_system) return defaultPerms;
  // ยังไม่ลงทะเบียน/รออนุมัติ → ไม่มีสิทธิ์ แม้ใน DB จะมี Role ชื่อ "pending" ที่ตั้ง scope ไว้
  if (!isActiveAccount(ctx.id, ctx.role_system)) return defaultPerms;

  try {
    const roles = await getCachedRoles();
    const myRole = roles.find((r) => String(r.role_name || '').toLowerCase() === String(ctx.role_system).toLowerCase());
    
    if (myRole) {
      return {
        viewScope: (String(myRole.view_scope || "NONE").toUpperCase()) as RbacScope,
        projectEditScope: (String(myRole.project_edit_scope || "NONE").toUpperCase()) as RbacScope,
        taskEditScope: (String(myRole.task_edit_scope || "NONE").toUpperCase()) as RbacScope,
        userManageScope: (String(myRole.user_manage_scope || "NONE").toUpperCase()) as RbacScope,
      };
    }
  } catch (e) {
    console.error("Failed to fetch roles from DB:", e);
  }

  // Fallback if DB fails or role not found
  if (ctx.isAdmin) {
    return {
      viewScope: "GLOBAL",
      projectEditScope: "GLOBAL",
      taskEditScope: "GLOBAL",
      userManageScope: "GLOBAL",
    };
  }

  return defaultPerms;
}

/**
 * Filter tasks by the user's department.
 * Admin sees everything. Others see only tasks where the assignee is in the same dept.
 */
export async function filterByDepartment<T extends Record<string, unknown>>(
  ctx: SessionContext,
  items: T[],
  getAssigneeEmail: (item: T) => string
): Promise<T[]> {
  if (!isActiveAccount(ctx.id, ctx.role_system)) return [];
  const perms = await getRolePermissions(ctx);
  if (perms.viewScope === "GLOBAL") return items;

  // Fetch all users from cache to build email → department map
  const users = await getCachedUsersLight();
  const emailToDept: Record<string, string> = {};
  const idToDept: Record<string, string> = {};
  const idToEmail: Record<string, string> = {};

  let myDept = (ctx.department || "").toLowerCase();

  users.forEach((u: { id: string | null; email: string | null; department_id: string | null }) => {
    const uEmail = (u.email || "").toLowerCase();
    const uDept = (u.department_id || "").toLowerCase();
    if (u.id) {
      idToDept[u.id] = uDept;
      idToEmail[u.id] = uEmail;
    }
    if (uEmail) {
      emailToDept[uEmail] = uDept;
      if (!myDept && uEmail === ctx.email.toLowerCase()) {
        myDept = uDept;
      }
    }
  });

  // แผนกของฉัน + หน่วยย่อยใต้แผนก
  const deptScope = perms.viewScope === "DEPT" ? await scopeForDept(myDept) : new Set<string>();

  // งานที่ยังไม่มีผู้รับผิดชอบ: เห็นได้เฉพาะเมื่อเห็นโปรเจกต์ของงานนั้น (เดิมคืนให้ทุกคน รวมถึง scope NONE)
  const hasUnassigned = items.some((item) => !String(getAssigneeEmail(item) || "").trim());
  const projectAccess = hasUnassigned ? await getProjectAccess(ctx) : null;

  return items.filter(item => {
    const assigneeEmailsStr = String(getAssigneeEmail(item) || "").toLowerCase();
    if (!assigneeEmailsStr.trim()) {
      const projectId = String(item.project_id || "");
      return !!projectId && !!projectAccess && hasProjectAccess(projectAccess, projectId);
    }

    const assigneeList = assigneeEmailsStr.split(",").map((e: string) => e.trim()).filter(Boolean);

    // Translate IDs to Emails where necessary (for "OWNED" check)
    const emails = assigneeList.map(item => item.includes("@") ? item : (idToEmail[item] || item));

    // Always include tasks explicitly assigned to me
    if (emails.includes(ctx.email.toLowerCase())) return true;

    if (perms.viewScope === "OWNED") return false;

    // Only those with DEPT viewScope can see tasks of other people in their department
    if (perms.viewScope === "DEPT" && deptScope.size > 0) {
      return assigneeList.some(item => {
        const dept = item.includes("@") ? emailToDept[item] : idToDept[item];
        return deptScope.has(dept || "");
      });
    }
    
    return false;
  });
}

// ---------------------------------------------------------------------------
// สิทธิ์เห็นรายละเอียดโปรเจกต์ (กฎชุดเดียวทุกหน้า — ดู projectAccessCore.ts)
// ---------------------------------------------------------------------------

type ProjectAccessRow = {
  id: string;
  project_code?: string | null;
  manager_id: string | null;
  department: string | null;
  managers: { user_id: string }[];
  departments: { department_id: string }[];
};

type DeptLight = { id: string; department_id: string; name?: string | null; parent_department_id?: string | null };
type UserLight = { id: string | null; email: string | null; department_id: string | null };

const accessCache = new Map<string, { at: number; access: ProjectAccess }>();
const ACCESS_CACHE_TTL_MS = 15 * 1000;

/** แผนกของผู้ใช้ปัจจุบัน (รหัสแผนก ตัวเล็ก) */
async function resolveMyDeptCode(ctx: SessionContext): Promise<string> {
  const users = (await getCachedUsersLight()) as UserLight[];
  const me = users.find(
    (u) => (ctx.id && u.id === ctx.id) || (u.email || "").toLowerCase() === ctx.email.toLowerCase()
  );
  const raw = me?.department_id || ctx.department || "";
  const depts = (await getCachedDeptsLight()) as DeptLight[];
  const { codes } = resolveDepartmentCodes(raw, depts);
  return (codes[0] || raw).toLowerCase();
}

/** ขอบเขตแผนกจากค่าแผนกดิบ (รหัส / id / ชื่อ): แผนกนั้น + หน่วยย่อยทุกชั้น (ตัวเล็ก) */
async function scopeForDept(raw: string): Promise<Set<string>> {
  if (!raw.trim()) return new Set();
  const depts = await getCachedDeptsLight();
  const code = resolveDepartmentCodes(raw, depts).codes[0] || raw;
  return departmentScopeCodes(code, depts);
}

/**
 * ขอบเขตแผนกของผู้ใช้ (ใช้กับ scope DEPT): แผนกของตัวเอง + หน่วยย่อยทุกชั้นใต้แผนก
 * เช่น หัวหน้าแผนกเห็น/แก้งานของทีมย่อยใต้แผนกได้
 */
/**
 * ดูหน้า Reports ได้: เห็นทั้งองค์กร (view_scope GLOBAL) หรือแก้โปรเจกต์ระดับแผนกขึ้นไป (project_edit_scope DEPT/GLOBAL)
 * — แทนการเดาจากชื่อ role ("manager", "md", ...) ซึ่งเปลี่ยนชื่อ role แล้วสิทธิ์เพี้ยน
 */
export async function canViewReports(ctx: SessionContext | null | undefined): Promise<boolean> {
  if (!isActiveContext(ctx)) return false;
  const perms = await getRolePermissions(ctx);
  return perms.viewScope === "GLOBAL" || perms.projectEditScope === "GLOBAL" || perms.projectEditScope === "DEPT";
}

export async function myDepartmentScope(ctx: SessionContext): Promise<Set<string>> {
  return scopeForDept(await resolveMyDeptCode(ctx));
}

/** แผนกของโปรเจกต์: จากตาราง ProjectDepartment ก่อน ถ้ายังว่างใช้ค่าข้อความเดิม */
export function projectDepartmentCodes(
  row: { department?: string | null; departments?: { department_id: string }[] },
  departments: DeptLight[]
): string[] {
  if (row.departments && row.departments.length) return row.departments.map((d) => d.department_id);
  return resolveDepartmentCodes(row.department || "", departments).codes;
}

/** ผู้รับผิดชอบหลักทั้งหมด: จาก ProjectManager ถ้ายังว่างใช้ manager_id เดิม */
export function projectManagerIds(row: { manager_id?: string | null; managers?: { user_id: string }[] }): string[] {
  const ids = (row.managers || []).map((m) => m.user_id);
  if (row.manager_id && !ids.includes(row.manager_id)) ids.push(row.manager_id);
  return ids;
}

export async function getProjectAccess(ctx: SessionContext): Promise<ProjectAccess> {
  // บัญชีที่ยังไม่ใช้งานได้ ไม่เห็นรายละเอียดโปรเจกต์ใด แม้จะเคยได้รับ task / เป็นผู้รับผิดชอบ
  if (!isActiveAccount(ctx.id, ctx.role_system)) return { all: false, ids: new Set() };
  const perms = await getRolePermissions(ctx);
  if (perms.viewScope === "GLOBAL") return { all: true };

  const key = [ctx.id, ctx.email, ctx.role_system].join("|");
  const hit = accessCache.get(key);
  if (hit && Date.now() - hit.at < ACCESS_CACHE_TTL_MS) return hit.access;

  const [rows, users, departments, myDeptCode, tasks, deptScope] = await Promise.all([
    prisma.project.findMany({
      select: {
        id: true,
        project_code: true,
        manager_id: true,
        department: true,
        managers: { select: { user_id: true } },
        departments: { select: { department_id: true } },
      },
    }) as Promise<ProjectAccessRow[]>,
    getCachedUsersLight() as Promise<UserLight[]>,
    getCachedDeptsLight() as Promise<DeptLight[]>,
    resolveMyDeptCode(ctx),
    // ค้นผ่าน TaskAssignee (มี index; ซิงก์กับ assignee_id ทุกครั้งที่บันทึก) แล้วยืนยันกับ assignee_id อีกชั้นด้านล่าง
    // แถวในตารางที่ค้างอยู่ (ถูกถอดจาก assignee_id แล้ว) จึงไม่ทำให้เห็นโปรเจกต์
    ctx.id
      ? prisma.task.findMany({
          where: assignedToUserWhere(ctx.id),
          select: { project_id: true, assignee_id: true },
        })
      : Promise.resolve([] as { project_id: string; assignee_id: string | null }[]),
    perms.viewScope === "DEPT" ? myDepartmentScope(ctx) : Promise.resolve(new Set<string>()),
  ]);

  const assignedProjectIds = new Set<string>();
  for (const t of tasks) {
    if (assigneeIdsOf(t.assignee_id).includes(ctx.id.toLowerCase())) {
      assignedProjectIds.add(t.project_id);
    }
  }

  const userDeptById = new Map<string, string>();
  for (const u of users) {
    if (u.id) {
      const code = resolveDepartmentCodes(u.department_id || "", departments).codes[0] || u.department_id || "";
      userDeptById.set(u.id, code.toLowerCase());
    }
  }

  const access = computeProjectAccess({
    userId: ctx.id,
    myDeptCode,
    deptScope,
    scope: perms.viewScope,
    projects: rows.map((r) => ({
      id: r.id,
      departmentCodes: projectDepartmentCodes(r, departments),
      managerIds: projectManagerIds(r),
    })),
    assignedProjectIds,
    userDeptById,
  });
  // task เก่าบางแถวเก็บ project_id เป็นรหัสโปรเจกต์ → ใส่รหัสของโปรเจกต์ที่เห็นได้ไว้ในชุดเดียวกัน
  if (!access.all) {
    for (const r of rows) {
      if (r.project_code && access.ids.has(r.id)) access.ids.add(r.project_code);
    }
  }
  accessCache.set(key, { at: Date.now(), access });
  return access;
}

/** ล้าง cache สิทธิ์ (เรียกหลังเปลี่ยนผู้รับผิดชอบ/แผนก/ผู้รับ task) */
export function invalidateProjectAccessCache() {
  accessCache.clear();
  // role/แผนกอาจเปลี่ยนด้วย — ล้าง cache เบาของ instance นี้ด้วย
  rolesCache = null;
  usersLightCache = null;
  deptsLightCache = null;
}

export async function canViewProject(ctx: SessionContext, projectId: string): Promise<boolean> {
  return hasProjectAccess(await getProjectAccess(ctx), projectId);
}

/**
 * กรองโปรเจกต์ให้เหลือเฉพาะที่ผู้ใช้เห็นรายละเอียดได้ (ชื่อเดิมคงไว้ ไม่ต้องแก้ทุกจุดที่เรียก)
 */
export async function filterProjectsByDepartment<T extends Record<string, unknown>>(
  ctx: SessionContext,
  projects: T[]
): Promise<T[]> {
  const access = await getProjectAccess(ctx);
  if (access.all) return projects;
  return projects.filter((p) => access.ids.has(String(p.id)));
}

/**
 * Check if the user has permission to edit a specific project.
 */
export async function canEditProject(ctx: SessionContext, project: ProjectPermissionInput | null | undefined): Promise<boolean> {
  const perms = await getRolePermissions(ctx);

  if (perms.projectEditScope === "GLOBAL") return true;
  if (perms.projectEditScope === "NONE") return false;
  if (!project) return false;

  // โหลดผู้รับผิดชอบ/แผนกจากตารางใหม่ ถ้า object ที่ส่งมายังไม่มี
  let row = project;
  if (project?.id && (!project.managers || !project.departments)) {
    row =
      (await prisma.project.findUnique({
        where: { id: String(project.id) },
        select: {
          id: true,
          manager_id: true,
          department: true,
          managers: { select: { user_id: true } },
          departments: { select: { department_id: true } },
        },
      })) || project;
  }

  // ผู้รับผิดชอบหลักคนใดก็ได้ แก้ได้ (ยกเว้น scope NONE)
  const managerIds = projectManagerIds(row);
  if (ctx.id && managerIds.includes(ctx.id)) return true;
  // ข้อมูลเก่าบางแถวเก็บ manager เป็นอีเมล
  if (managerIds.some((m) => m.toLowerCase() === ctx.email.toLowerCase())) return true;

  if (perms.projectEditScope === "OWNED") return false;

  const departments = (await getCachedDeptsLight()) as DeptLight[];
  const scope = await myDepartmentScope(ctx);
  if (scope.size === 0) return false;

  let depts = projectDepartmentCodes(row, departments).map((d) => d.toLowerCase());
  if (depts.length === 0) {
    // โปรเจกต์ที่ยังไม่มีแผนก: ใช้แผนกของผู้รับผิดชอบหลัก
    const users = (await getCachedUsersLight()) as UserLight[];
    depts = managerIds
      .map((m) => users.find((u) => u.id === m)?.department_id || "")
      .map((d) => (resolveDepartmentCodes(d, departments).codes[0] || d).toLowerCase())
      .filter(Boolean);
  }
  return depts.some((d) => scope.has(d));
}

/**
 * ผู้ใช้เป็นผู้รับผิดชอบหลักคนใดคนหนึ่งของโปรเจกต์หรือไม่
 * (ตาราง ProjectManager + manager_id เดิม ซึ่งข้อมูลเก่าบางแถวเก็บเป็นอีเมล)
 */
export async function isProjectManager(ctx: SessionContext, project: ProjectPermissionInput | null | undefined): Promise<boolean> {
  if (!project || !isActiveAccount(ctx.id, ctx.role_system)) return false;
  let row = project;
  if (project.id && !Array.isArray(project.managers)) {
    row =
      (await prisma.project.findUnique({
        where: { id: String(project.id) },
        select: { id: true, manager_id: true, managers: { select: { user_id: true } } },
      })) || project;
  }
  const ids = projectManagerIds(row).map((m) => String(m).toLowerCase());
  const legacy = String(project.manager || project.manager_email || "").toLowerCase();
  if (legacy) ids.push(legacy);
  if (ctx.id && ids.includes(ctx.id.toLowerCase())) return true;
  return ids.includes(ctx.email.toLowerCase());
}

/**
 * Check if the user has permission to edit a specific task.
 */
export async function canEditTask(
  ctx: SessionContext,
  task: TaskPermissionInput | null | undefined,
  project: ProjectPermissionInput | null | undefined
): Promise<boolean> {
  const perms = await getRolePermissions(ctx);

  if (perms.taskEditScope === "GLOBAL") return true;
  if (perms.taskEditScope === "NONE") return false;

  if (isTaskAssignee(ctx, task)) return true;
  return canManageTask(ctx, task, project);
}

/**
 * ผู้ใช้เป็นผู้รับผิดชอบของ task นี้หรือไม่ (จาก assignee_id / assignee_email เท่านั้น)
 * อ่านจากฟิลด์ assignee_id ซึ่งเป็นค่าหลัก (TaskAssignee ใช้เพื่อค้นหาเร็ว — ดู assignedToUserWhere)
 */
export function isTaskAssignee(ctx: SessionContext, task: TaskPermissionInput | null | undefined): boolean {
  if (!isActiveAccount(ctx.id, ctx.role_system)) return false;
  if (ctx.id && assigneeIdsOf(task?.assignee_id).includes(ctx.id.toLowerCase())) return true;
  return assigneeIdsOf(task?.assignee_email).includes(ctx.email.toLowerCase());
}

/** แยก "a, b,c" → ["a","b","c"] (ตัวเล็ก) */
export function assigneeIdsOf(raw: unknown): string[] {
  return String(raw ?? "").toLowerCase().split(",").map((s) => s.trim()).filter(Boolean);
}

/**
 * สิทธิ์ "จัดการ" task (แก้ได้ทุกฟิลด์ รวมผู้รับผิดชอบ/วันที่/ชื่องาน):
 * GLOBAL, ผู้รับผิดชอบหลักของโปรเจกต์, หรือ DEPT ที่แก้โปรเจกต์ได้/ผู้รับงานอยู่ในแผนกเดียวกัน
 * การเป็นแค่ผู้รับงาน (assignee) ไม่นับ — ผู้รับงานแก้ได้เฉพาะสถานะ/ความคืบหน้า/รายละเอียด
 */
export async function canManageTask(
  ctx: SessionContext,
  task: TaskPermissionInput | null | undefined,
  project: ProjectPermissionInput | null | undefined
): Promise<boolean> {
  const perms = await getRolePermissions(ctx);

  if (perms.taskEditScope === "GLOBAL") return true;
  if (perms.taskEditScope === "NONE") return false;

  const assigneeIdList = assigneeIdsOf(task?.assignee_id);
  const assigneeEmails = assigneeIdsOf(task?.assignee_email);

  // ผู้รับผิดชอบหลักของโปรเจกต์ (ทุกคนในตาราง ProjectManager + manager_id เดิม) แก้ task ได้ทุกแผนก
  if (project && (await isProjectManager(ctx, project))) return true;

  if (perms.taskEditScope === "OWNED") return false;

  if (perms.taskEditScope === "DEPT") {

    if (project && await canEditProject(ctx, project)) {
      return true;
    }
    
    const users = await getCachedUsersLight();
    const emailToDept: Record<string, string> = {};
    const idToDept: Record<string, string> = {};
    let myDept = (ctx.department || "").toLowerCase();
    
    users.forEach((u: { id: string | null; email: string | null; department_id: string | null }) => {
      const uEmail = (u.email || "").toLowerCase();
      if (uEmail) {
        emailToDept[uEmail] = (u.department_id || "").toLowerCase();
        if (!myDept && uEmail === ctx.email.toLowerCase()) {
          myDept = (u.department_id || "").toLowerCase();
        }
      }
      if (u.id) {
        idToDept[u.id] = (u.department_id || "").toLowerCase();
      }
    });

    // แผนกของฉัน + หน่วยย่อยใต้แผนก
    const scope = await scopeForDept(myDept);
    if (scope.size > 0) {
      // Check by email
      const emailMatch = assigneeEmails.some((email: string) => scope.has(emailToDept[email] || ""));
      if (emailMatch) return true;
      // Check by user ID (assignee_id may be UUID)
      const idMatch = assigneeIdList.some((uid: string) => scope.has(idToDept[uid] || ""));
      if (idMatch) return true;
    }
  }

  return false;
}


/**
 * โหลด task (และโปรเจกต์ของมัน) แล้วเช็ก canEditTask
 * ใช้กับฟีเจอร์ที่เพิ่มคนเป็น assignee ทางอ้อม (เช่น Plan) เพื่อกันการยกระดับสิทธิ์ตัวเอง
 */
export async function canEditTaskById(ctx: SessionContext, taskId: string): Promise<boolean> {
  if (!taskId) return true;
  const task = await prisma.task.findUnique({ where: { id: taskId } });
  if (!task) return false;
  const project = task.project_id
    ? await prisma.project.findFirst({ where: { OR: [{ id: task.project_id }, { project_code: task.project_id }] } })
    : null;
  return canEditTask(ctx, task, project);
}

/**
 * ผู้ใช้เห็น task นี้ได้หรือไม่: เห็นตามแผนกของ assignee (เหมือน GET /api/tasks)
 * หรือเห็นโปรเจกต์ที่ task สังกัด (เหมือนหน้า project)
 */
export async function canViewTask(ctx: SessionContext, taskId: string): Promise<boolean> {
  const task = await prisma.task.findUnique({ where: { id: taskId } });
  if (!task) return false;

  const byAssignee = await filterByDepartment(ctx, [task as unknown as Record<string, unknown>], (t) => String(t.assignee_id || ""));
  if (byAssignee.length > 0) return true;

  if (task.project_id) {
    const project = await prisma.project.findFirst({ where: { OR: [{ id: task.project_id }, { project_code: task.project_id }] } });
    if (project) {
      const visible = await filterProjectsByDepartment(ctx, [project as unknown as Record<string, unknown>]);
      if (visible.length > 0) return true;
    }
  }
  return false;
}

/**
 * ดู Audit Trail ทั้งระบบได้หรือไม่: บัญชีใช้งานได้ และเป็นแอดมิน หรือ role มี view_scope = GLOBAL
 * (ผู้ใช้ทั่วไปดูได้เฉพาะ "ประวัติการแก้ไข" ของโปรเจกต์/งาน/Issue ที่ตัวเองเห็น)
 */
export async function canViewAuditTrail(ctx: SessionContext | null | undefined): Promise<boolean> {
  if (!isActiveContext(ctx)) return false;
  if (ctx.isAdmin) return true;
  return (await getRolePermissions(ctx)).viewScope === "GLOBAL";
}

/**
 * จัดการ Project Template (สร้าง/แก้/ปิด/ลบ): แอดมินได้เสมอ, role อื่นตามสวิตช์ Role.can_manage_templates
 * (การ "ใช้" เทมเพลตตอนสร้างโปรเจกต์ ใช้สิทธิ์สร้าง/แก้โปรเจกต์ตามปกติ)
 */
export async function canManageTemplates(ctx: SessionContext | null | undefined): Promise<boolean> {
  if (!isActiveContext(ctx)) return false;
  if (ctx.isAdmin) return true;
  const roles = await getCachedRoles();
  const myRole = roles.find((r: { role_name?: string | null }) => String(r.role_name || "").toLowerCase() === String(ctx.role_system).toLowerCase());
  return myRole?.can_manage_templates === true;
}

/** แชร์ Saved View ให้ทั้งองค์กร: แอดมิน หรือผู้เห็นข้อมูลทั้งองค์กร (view_scope GLOBAL) */
export async function canShareSavedViews(ctx: SessionContext | null | undefined): Promise<boolean> {
  // กติกาเดียวกับผู้ดู Audit Trail ทั้งระบบ (ผู้เห็นข้อมูลทั้งองค์กร)
  return canViewAuditTrail(ctx);
}

/**
 * แก้ผังองค์กรได้หรือไม่: แอดมิน หรือ role ที่จัดการผู้ใช้ได้ทั้งองค์กร (user_manage_scope = GLOBAL)
 * (ดูผังได้ทุกคนที่บัญชีใช้งานได้)
 */
export async function canManageOrg(ctx: SessionContext | null | undefined): Promise<boolean> {
  if (!isActiveContext(ctx)) return false;
  if (ctx.isAdmin) return true;
  return (await getRolePermissions(ctx)).userManageScope === "GLOBAL";
}
