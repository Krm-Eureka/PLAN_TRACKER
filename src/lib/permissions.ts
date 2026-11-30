import { IS_TEST_MODE } from "@/lib/testMode";
import { isAdminRole } from "@/lib/roles";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/app/api/auth/[...nextauth]/route";
import { prisma } from "@/lib/prisma";
import {
  computeProjectAccess,
  hasProjectAccess,
  resolveDepartmentCodes,
  type ProjectAccess,
} from "@/lib/projectAccessCore";

export interface SessionContext {
  id: string;
  token: string;
  email: string;
  name_en?: string;
  name_th?: string;
  department: string;
  division: string;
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
      division: "HQ",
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

  return {
    id: session.id || (session?.user as any)?.id || "",
    token,
    email: session.user.email,
    name_en: (session?.user as any)?.name_en || session?.user?.name || "",
    name_th: (session?.user as any)?.name_th || "",
    department: session.department || "",
    division: session.division || "",
    role_system: session.role_system || "member",
    isAdmin: isAdminRole(session.role_system),
  };
}

// Short-term in-memory cache to prevent redundant DB roundtrips on permission checks (30s TTL)
let rolesCache: { data: any[]; timestamp: number } | null = null;
let usersLightCache: { data: any[]; timestamp: number } | null = null;
let deptsLightCache: { data: any[]; timestamp: number } | null = null;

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
    const depts = await prisma.department.findMany({ select: { id: true, department_id: true, department_name: true } });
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

  try {
    const roles = await getCachedRoles();
    const myRole = roles.find((r: any) => String(r.role_name || '').toLowerCase() === String(ctx.role_system).toLowerCase());
    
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

  return items.filter(item => {
    const assigneeEmailsStr = String(getAssigneeEmail(item) || "").toLowerCase();
    if (!assigneeEmailsStr) return true; // Include if no assignee

    const assigneeList = assigneeEmailsStr.split(",").map((e: string) => e.trim()).filter(Boolean);

    // Translate IDs to Emails where necessary (for "OWNED" check)
    const emails = assigneeList.map(item => item.includes("@") ? item : (idToEmail[item] || item));

    // Always include tasks explicitly assigned to me
    if (emails.includes(ctx.email.toLowerCase())) return true;

    if (perms.viewScope === "OWNED") return false;

    // Only those with DEPT viewScope can see tasks of other people in their department
    if (perms.viewScope === "DEPT" && myDept !== "") {
      return assigneeList.some(item => {
        const dept = item.includes("@") ? emailToDept[item] : idToDept[item];
        return (dept || "") === myDept;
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
  manager_id: string | null;
  department: string | null;
  managers: { user_id: string }[];
  departments: { department_id: string }[];
};

type DeptLight = { id: string; department_id: string; department_name?: string | null; name?: string | null };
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
  const perms = await getRolePermissions(ctx);
  if (perms.viewScope === "GLOBAL") return { all: true };

  const key = [ctx.id, ctx.email, ctx.role_system].join("|");
  const hit = accessCache.get(key);
  if (hit && Date.now() - hit.at < ACCESS_CACHE_TTL_MS) return hit.access;

  const [rows, users, departments, myDeptCode, tasks] = await Promise.all([
    prisma.project.findMany({
      select: {
        id: true,
        manager_id: true,
        department: true,
        managers: { select: { user_id: true } },
        departments: { select: { department_id: true } },
      },
    }) as Promise<ProjectAccessRow[]>,
    getCachedUsersLight() as Promise<UserLight[]>,
    getCachedDeptsLight() as Promise<DeptLight[]>,
    resolveMyDeptCode(ctx),
    ctx.id
      ? prisma.task.findMany({
          where: {
            OR: [{ assignee_id: { contains: ctx.id } }, { assignees: { some: { user_id: ctx.id } } }],
          },
          select: { project_id: true, assignee_id: true, assignees: { select: { user_id: true } } },
        })
      : Promise.resolve([] as { project_id: string; assignee_id: string | null; assignees: { user_id: string }[] }[]),
  ]);

  const assignedProjectIds = new Set<string>();
  for (const t of tasks) {
    const ids = String(t.assignee_id || "").split(",").map((x) => x.trim());
    if (ids.includes(ctx.id) || t.assignees.some((a) => a.user_id === ctx.id)) {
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
    scope: perms.viewScope,
    projects: rows.map((r) => ({
      id: r.id,
      departmentCodes: projectDepartmentCodes(r, departments),
      managerIds: projectManagerIds(r),
    })),
    assignedProjectIds,
    userDeptById,
  });
  accessCache.set(key, { at: Date.now(), access });
  return access;
}

/** ล้าง cache สิทธิ์ (เรียกหลังเปลี่ยนผู้รับผิดชอบ/แผนก/ผู้รับ task) */
export function invalidateProjectAccessCache() {
  accessCache.clear();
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
export async function canEditProject(ctx: SessionContext, project: any): Promise<boolean> {
  const perms = await getRolePermissions(ctx);

  if (perms.projectEditScope === "GLOBAL") return true;
  if (perms.projectEditScope === "NONE") return false;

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
  const myDept = await resolveMyDeptCode(ctx);
  if (!myDept) return false;

  let depts = projectDepartmentCodes(row, departments).map((d) => d.toLowerCase());
  if (depts.length === 0) {
    // โปรเจกต์ที่ยังไม่มีแผนก: ใช้แผนกของผู้รับผิดชอบหลัก
    const users = (await getCachedUsersLight()) as UserLight[];
    depts = managerIds
      .map((m) => users.find((u) => u.id === m)?.department_id || "")
      .map((d) => (resolveDepartmentCodes(d, departments).codes[0] || d).toLowerCase())
      .filter(Boolean);
  }
  return depts.includes(myDept);
}

/**
 * Check if the user has permission to edit a specific task.
 */
export async function canEditTask(ctx: SessionContext, task: any, project: any): Promise<boolean> {
  const perms = await getRolePermissions(ctx);

  if (perms.taskEditScope === "GLOBAL") return true;
  if (perms.taskEditScope === "NONE") return false;

  // Check by user ID directly (assignee_id may be a UUID)
  const assigneeIdStr = String(task.assignee_id || "").toLowerCase();
  const assigneeIdList = assigneeIdStr.split(",").map((e: string) => e.trim()).filter(Boolean);
  if (ctx.id && assigneeIdList.includes(ctx.id.toLowerCase())) return true;

  // Check by email
  const assigneeEmailsStr = String(task.assignee_email || "").toLowerCase();
  const assigneeEmails = assigneeEmailsStr.split(",").map((e: string) => e.trim()).filter(Boolean);
  if (assigneeEmails.includes(ctx.email.toLowerCase())) return true;

  if (project) {
    let managerEmail = String(project.manager_id || project.manager || project.manager_email || "").toLowerCase();
    if (managerEmail && !managerEmail.includes("@")) {
      const users = await getCachedUsersLight();
      const user = users.find((u: any) => u.id === managerEmail);
      if (user && user.email) {
        managerEmail = user.email.toLowerCase();
      }
    }
    if (managerEmail && managerEmail === ctx.email.toLowerCase()) return true;
  }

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

    if (myDept !== "") {
      // Check by email
      const emailMatch = assigneeEmails.some((email: string) => (emailToDept[email] || "") === myDept);
      if (emailMatch) return true;
      // Check by user ID (assignee_id may be UUID)
      const idMatch = assigneeIdList.some((uid: string) => (idToDept[uid] || "") === myDept);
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
