import { beforeEach, describe, expect, it, vi } from "vitest";

// ---- fixtures: 2 แผนก, ผู้ใช้ 4 คน, role 3 ระดับ ----
const roles = [
  { role_name: "admin", view_scope: "GLOBAL", project_edit_scope: "GLOBAL", task_edit_scope: "GLOBAL", user_manage_scope: "GLOBAL" },
  { role_name: "manager", view_scope: "DEPT", project_edit_scope: "DEPT", task_edit_scope: "DEPT", user_manage_scope: "NONE" },
  { role_name: "member", view_scope: "OWNED", project_edit_scope: "OWNED", task_edit_scope: "OWNED", user_manage_scope: "NONE" },
  // ตั้งใจให้ scope กว้าง เพื่อพิสูจน์ว่า pending ไม่ได้สิทธิ์แม้ DB จะตั้งไว้ผิด
  { role_name: "pending", view_scope: "GLOBAL", project_edit_scope: "GLOBAL", task_edit_scope: "GLOBAL", user_manage_scope: "GLOBAL" },
];
const users = [
  { id: "u-admin", email: "admin@co.th", department_id: "IT", emp_id: "1" },
  { id: "u-mgr-it", email: "mgr@co.th", department_id: "IT", emp_id: "2" },
  { id: "u-mem-it", email: "mem@co.th", department_id: "IT", emp_id: "3" },
  { id: "u-mem-hr", email: "hr@co.th", department_id: "HR", emp_id: "4" },
  { id: "u-net", email: "net@co.th", department_id: "IT-NET", emp_id: "5" },
];
const departments = [
  { id: "d-it", department_id: "IT", name: "IT" },
  { id: "d-hr", department_id: "HR", name: "HR" },
  // ทีมย่อยใต้แผนก IT (ต้นไม้องค์กร)
  { id: "d-it-net", department_id: "IT-NET", name: "IT Network", parent_department_id: "IT" },
];

// โปรเจกต์สำหรับทดสอบสิทธิ์เห็น: p1 แผนก IT, p2 แผนก HR, p3 ร่วม IT+HR (ตารางใหม่), p4 ไม่มีแผนก/ไม่มีผู้รับผิดชอบ
const projectsForAccess = [
  { id: "p1", manager_id: "u-mgr-it", department: "IT", managers: [], departments: [] },
  { id: "p2", manager_id: null, department: "d-hr", managers: [], departments: [] },
  { id: "p3", manager_id: null, department: null, managers: [{ user_id: "u-mem-hr" }], departments: [{ department_id: "IT" }, { department_id: "HR" }] },
  { id: "p4", manager_id: null, department: null, managers: [], departments: [] },
  { id: "p5", manager_id: null, department: null, managers: [], departments: [{ department_id: "IT-NET" }] },
];
// mem-it ได้รับ task ใน p2 (ข้ามแผนก)
const tasksForAccess = [{ project_id: "p2", assignee_id: "u-mem-it", assignees: [] }];
// ตาราง TaskAssignee: t9 มีผู้รับงานเฉพาะในตารางใหม่ (ฟิลด์เดิมว่าง)
const taskAssigneeRows: Record<string, { user_id: string }[]> = { t9: [{ user_id: "u-mem-hr" }] };
// แถว User จริงใน DB (ใช้กับ getSessionContext)
const dbUsers: Record<string, { id: string; role_system: string | null; department_id: string; name_en: string; name_th: string }> = {
  "mem@co.th": { id: "u-mem-it", role_system: "member", department_id: "IT", name_en: "Mem", name_th: "" },
  "demoted@co.th": { id: "u-demoted", role_system: "pending", department_id: "IT", name_en: "Demoted", name_th: "" },
};

vi.mock("@/lib/prisma", () => ({
  prisma: {
    role: { findMany: vi.fn(async () => roles) },
    user: {
      findMany: vi.fn(async () => users),
      findUnique: vi.fn(async ({ where }: { where: { email: string } }) => dbUsers[where.email] ?? null),
    },
    department: { findMany: vi.fn(async () => departments) },
    project: {
      findUnique: vi.fn(async () => null),
      findMany: vi.fn(async () => projectsForAccess),
    },
    task: { findMany: vi.fn(async () => tasksForAccess) },
    taskAssignee: {
      findMany: vi.fn(async ({ where }: { where: { task_id: string } }) => taskAssigneeRows[where.task_id] ?? []),
    },
  },
}));
vi.mock("next-auth/next", () => ({ getServerSession: vi.fn() }));
vi.mock("@/app/api/auth/[...nextauth]/route", () => ({ authOptions: {} }));

import { getServerSession } from "next-auth/next";
import {
  canEditProject,
  canEditTask,
  canManageOrg,
  canManageTask,
  canViewReports,
  getProjectAccess,
  isProjectManager,
  getSessionContext,
  invalidateProjectAccessCache,
  isActiveContext,
  filterByDepartment,
  getRolePermissions,
  myDepartmentScope,
  type SessionContext,
} from "@/lib/permissions";

const ctx = (id: string, role: string): SessionContext => {
  const u = users.find((x) => x.id === id)!;
  return { id, token: "", email: u.email, department: u.department_id, role_system: role, isAdmin: role === "admin" };
};

const admin = ctx("u-admin", "admin");
const mgrIT = ctx("u-mgr-it", "manager");
const memIT = ctx("u-mem-it", "member");
const memHR = ctx("u-mem-hr", "member");

const projectIT = { id: "p1", manager_id: "u-mgr-it", department: "IT" };
const taskOfMemIT = { id: "t1", assignee_id: "u-mem-it", assignee_email: "" };
const taskOfHR = { id: "t2", assignee_id: "u-mem-hr", assignee_email: "" };

beforeEach(() => vi.clearAllMocks());

describe("getRolePermissions", () => {
  it("reads scopes from the Role table", async () => {
    expect((await getRolePermissions(mgrIT)).taskEditScope).toBe("DEPT");
  });

  it("unknown role gets no permissions", async () => {
    const p = await getRolePermissions({ ...memIT, role_system: "intern", isAdmin: false });
    expect(p).toEqual({ viewScope: "NONE", projectEditScope: "NONE", taskEditScope: "NONE", userManageScope: "NONE" });
  });

  const NONE = { viewScope: "NONE", projectEditScope: "NONE", taskEditScope: "NONE", userManageScope: "NONE" };

  it("pending role gets no permissions even if the Role row grants some", async () => {
    expect(await getRolePermissions({ ...memIT, role_system: "pending", isAdmin: false })).toEqual(NONE);
  });

  it("a session with no user record gets no permissions, whatever its role says", async () => {
    expect(await getRolePermissions({ ...memIT, id: "", role_system: "member" })).toEqual(NONE);
    expect(await getRolePermissions({ ...admin, id: "" })).toEqual(NONE);
  });
});

describe("canManageOrg (แก้ผังองค์กร)", () => {
  it("admin or user_manage_scope GLOBAL only", async () => {
    expect(await canManageOrg(admin)).toBe(true);
    expect(await canManageOrg({ ...mgrIT, role_system: "admin", isAdmin: false })).toBe(true);
    expect(await canManageOrg(mgrIT)).toBe(false);
    expect(await canManageOrg(memIT)).toBe(false);
  });

  it("pending, missing user or no session cannot", async () => {
    expect(await canManageOrg({ ...memIT, role_system: "pending", isAdmin: false })).toBe(false);
    expect(await canManageOrg({ ...admin, id: "" })).toBe(false);
    expect(await canManageOrg(null)).toBe(false);
  });
});

describe("getSessionContext (อ่านสิทธิ์สดจาก DB)", () => {
  const session = (email: string, role_system: string, id = "") =>
    vi.mocked(getServerSession).mockResolvedValue({ user: { email }, id, role_system, expires: "" } as never);

  it("company account with no User row becomes pending with no id (not member)", async () => {
    session("stranger@co.th", "member", "stale-id");
    const c = await getSessionContext();
    expect(c).toMatchObject({ id: "", role_system: "pending", isAdmin: false });
    expect(isActiveContext(c)).toBe(false);
  });

  it("uses the role from the DB, not the (up to 5 min old) JWT", async () => {
    session("demoted@co.th", "admin", "u-demoted");
    const c = await getSessionContext();
    expect(c).toMatchObject({ id: "u-demoted", role_system: "pending", isAdmin: false });
    expect(isActiveContext(c)).toBe(false);
  });

  it("active user stays active", async () => {
    session("mem@co.th", "member", "u-mem-it");
    const c = await getSessionContext();
    expect(c).toMatchObject({ id: "u-mem-it", role_system: "member", department: "IT" });
    expect(isActiveContext(c)).toBe(true);
  });
  // Google access token ส่งต่อเฉพาะบัญชีที่ active — กัน route ที่เช็คแค่ token แล้วเรียก Google แทนผู้ใช้
  const withToken = (email: string, role_system: string, id = "") =>
    vi.mocked(getServerSession).mockResolvedValue({ user: { email }, id, role_system, accessToken: "g-token", expires: "" } as never);

  it("passes the Google token only to active accounts", async () => {
    withToken("mem@co.th", "member", "u-mem-it");
    expect((await getSessionContext())?.token).toBe("g-token");
  });

  it("strips the Google token when the DB says pending (stale JWT)", async () => {
    withToken("demoted@co.th", "admin", "u-demoted");
    expect((await getSessionContext())?.token).toBe("");
  });

  it("strips the Google token when there is no User row", async () => {
    withToken("stranger@co.th", "member", "stale-id");
    expect((await getSessionContext())?.token).toBe("");
  });
});

describe("isProjectManager", () => {
  const managed = { id: "p1", manager_id: "u-mgr-it", managers: [{ user_id: "u-mgr-it" }] };

  it("the project manager is recognised while active", async () => {
    expect(await isProjectManager(mgrIT, managed)).toBe(true);
  });

  it("a pending or unregistered account is never a manager, even if listed", async () => {
    expect(await isProjectManager({ ...mgrIT, role_system: "pending", isAdmin: false }, managed)).toBe(false);
    expect(await isProjectManager({ ...mgrIT, id: "" }, { ...managed, managers: [{ user_id: "" }], manager_id: "" })).toBe(false);
  });
});

describe("canViewReports (RBAC instead of role names)", () => {
  it("GLOBAL view or DEPT/GLOBAL project edit can see Reports", async () => {
    expect(await canViewReports(admin)).toBe(true);
    expect(await canViewReports(mgrIT)).toBe(true);
  });

  it("OWNED-only roles, pending, unknown roles and no session cannot", async () => {
    expect(await canViewReports(memIT)).toBe(false);
    expect(await canViewReports({ ...memIT, role_system: "pending", isAdmin: false })).toBe(false);
    // ชื่อ role มีคำว่า manager แต่ไม่มีแถวใน Role → ไม่มีสิทธิ์ (เดิมเช็ค .includes("manager"))
    expect(await canViewReports({ ...memIT, role_system: "project manager", isAdmin: false })).toBe(false);
    expect(await canViewReports(null)).toBe(false);
  });
});

describe("canEditTask", () => {
  it("admin can edit any task", async () => {
    expect(await canEditTask(admin, taskOfHR, null)).toBe(true);
  });

  it("member can edit a task assigned to them", async () => {
    expect(await canEditTask(memIT, taskOfMemIT, projectIT)).toBe(true);
  });

  it("member cannot edit a task of another department", async () => {
    expect(await canEditTask(memIT, taskOfHR, null)).toBe(false);
  });

  it("member cannot edit a colleague's task in the same department (OWNED scope)", async () => {
    const colleagueTask = { id: "t3", assignee_id: "u-mgr-it", assignee_email: "" };
    expect(await canEditTask(memIT, colleagueTask, null)).toBe(false);
  });

  it("DEPT manager can edit tasks assigned within their department", async () => {
    expect(await canEditTask(mgrIT, taskOfMemIT, null)).toBe(true);
  });

  it("DEPT manager cannot edit tasks of another department", async () => {
    expect(await canEditTask(mgrIT, taskOfHR, null)).toBe(false);
  });

  it("project manager can edit tasks in their project", async () => {
    expect(await canEditTask(mgrIT, taskOfHR, projectIT)).toBe(true);
  });

  it("a co-manager listed only in ProjectManager can edit tasks of any department (OWNED scope)", async () => {
    // memHR เป็นผู้รับผิดชอบร่วมของ p3 ผ่านตาราง ProjectManager เท่านั้น (manager_id ว่าง)
    const p3 = { id: "p3", manager_id: null, managers: [{ user_id: "u-mem-hr" }] };
    expect(await canEditTask(memHR, taskOfMemIT, p3)).toBe(true);
  });

  it("a stale TaskAssignee row (person removed from assignee_id) gives no edit right", async () => {
    // TaskAssignee มาจาก backfill ครั้งเดียว — คนที่ถูกถอดออกจากงานแล้วยังค้างอยู่ในตาราง
    const t9 = { id: "t9", assignee_id: "", assignee_email: "" };
    expect(await canEditTask(memHR, t9, null)).toBe(false);
  });
});

describe("canManageTask (แก้ได้ทุกฟิลด์)", () => {
  it("an assignee alone cannot manage their own task", async () => {
    expect(await canEditTask(memIT, taskOfMemIT, projectIT)).toBe(true);
    expect(await canManageTask(memIT, taskOfMemIT, projectIT)).toBe(false);
  });

  it("project manager, DEPT head and GLOBAL can manage", async () => {
    expect(await canManageTask(mgrIT, taskOfHR, projectIT)).toBe(true);
    expect(await canManageTask(mgrIT, taskOfMemIT, null)).toBe(true);
    expect(await canManageTask(admin, taskOfHR, null)).toBe(true);
  });

  it("DEPT head cannot manage another department's task outside their projects", async () => {
    expect(await canManageTask(mgrIT, taskOfHR, null)).toBe(false);
  });

  it("pending user cannot edit even a task assigned to them", async () => {
    expect(await canEditTask({ ...memIT, role_system: "pending" }, taskOfMemIT, projectIT)).toBe(false);
  });
});

describe("canEditProject", () => {
  it("manager of the project can edit it", async () => {
    expect(await canEditProject(mgrIT, projectIT)).toBe(true);
  });

  it("member (OWNED) cannot edit a project they do not manage", async () => {
    expect(await canEditProject(memIT, projectIT)).toBe(false);
  });

  it("member of another department cannot edit", async () => {
    expect(await canEditProject(memHR, projectIT)).toBe(false);
  });
});

describe("filterByDepartment", () => {
  const tasks = [taskOfMemIT, taskOfHR];

  it("admin sees everything", async () => {
    expect(await filterByDepartment(admin, tasks, (t) => t.assignee_id)).toHaveLength(2);
  });

  it("DEPT manager sees only their department", async () => {
    const seen = await filterByDepartment(mgrIT, tasks, (t) => t.assignee_id);
    expect(seen.map((t) => t.id)).toEqual(["t1"]);
  });

  it("OWNED member sees only their own tasks", async () => {
    const seen = await filterByDepartment(memHR, tasks, (t) => t.assignee_id);
    expect(seen.map((t) => t.id)).toEqual(["t2"]);
  });

  describe("unassigned tasks follow project visibility", () => {
    beforeEach(() => invalidateProjectAccessCache());
    const unassignedP1 = { id: "u1", project_id: "p1", assignee_id: "" };
    const unassignedP2 = { id: "u2", project_id: "p2", assignee_id: "" };
    const unassignedNoProject = { id: "u3", project_id: "", assignee_id: "" };
    const list = [unassignedP1, unassignedP2, unassignedNoProject];

    it("DEPT manager sees unassigned tasks of own-department projects only", async () => {
      const seen = await filterByDepartment(mgrIT, list, (t) => t.assignee_id);
      expect(seen.map((t) => t.id)).toEqual(["u1"]);
    });

    it("member sees unassigned tasks only in projects they work on", async () => {
      expect((await filterByDepartment(memIT, list, (t) => t.assignee_id)).map((t) => t.id)).toEqual(["u2"]);
      expect(await filterByDepartment(memHR, list, (t) => t.assignee_id)).toEqual([]);
    });

    it("pending user sees none, not even tasks/projects they were assigned before", async () => {
      const pending = { ...memIT, role_system: "pending" };
      expect(await filterByDepartment(pending, list, (t) => t.assignee_id)).toEqual([]);
      expect(await filterByDepartment(pending, [taskOfMemIT], (t) => t.assignee_id)).toEqual([]);
      const access = await getProjectAccess(pending);
      expect(access.all ? "ALL" : [...access.ids]).toEqual([]);
    });
  });
});

describe("getProjectAccess (กฎการมองเห็นชุดเดียว)", () => {
  beforeEach(() => invalidateProjectAccessCache());
  const ids = async (c: SessionContext) => {
    const a = await getProjectAccess(c);
    return a.all ? "ALL" : [...a.ids].sort();
  };

  it("GLOBAL sees everything", async () => {
    expect(await ids(admin)).toBe("ALL");
  });

  it("DEPT manager sees own-department projects incl. shared ones and sub-team projects, not projects with no department", async () => {
    // p5 เป็นของทีม IT-NET ซึ่งอยู่ใต้แผนก IT
    expect(await ids(mgrIT)).toEqual(["p1", "p3", "p5"]);
  });

  it("member sees only projects they manage or have a task in (even in another department)", async () => {
    expect(await ids(memIT)).toEqual(["p2"]);
    expect(await ids(memHR)).toEqual(["p3"]);
  });
});

describe("stale relation tables are not trusted", () => {
  beforeEach(() => invalidateProjectAccessCache());

  it("a TaskAssignee row alone (removed from assignee_id) does not grant project visibility", async () => {
    const { prisma } = await import("@/lib/prisma");
    vi.mocked(prisma.task.findMany).mockResolvedValueOnce([
      { project_id: "p1", assignee_id: "", assignees: [{ user_id: "u-mem-hr" }] },
    ] as never);
    const a = await getProjectAccess(memHR);
    expect(a.all ? "ALL" : [...a.ids].sort()).toEqual(["p3"]);
  });
});

describe("assigned-task lookup uses the indexed TaskAssignee relation", () => {
  beforeEach(() => invalidateProjectAccessCache());

  it("queries tasks through assignees, not a substring match on assignee_id", async () => {
    const { prisma } = await import("@/lib/prisma");
    vi.mocked(prisma.task.findMany).mockClear();
    await getProjectAccess(memIT);
    const where = (vi.mocked(prisma.task.findMany).mock.calls[0]?.[0] as { where?: unknown } | undefined)?.where;
    expect(where).toEqual({ assignees: { some: { user_id: "u-mem-it" } } });
  });

  it("canEditProject is false (not a crash) when the project is missing", async () => {
    expect(await canEditProject(memIT, null)).toBe(false);
  });
});

describe("DEPT scope includes sub-units under the department", () => {
  beforeEach(() => invalidateProjectAccessCache());
  const taskOfNet = { id: "t-net", project_id: "p5", assignee_id: "u-net" };
  const hrManager = ctx("u-mem-hr", "manager");

  it("the IT manager sees and can manage work of the IT-NET team", async () => {
    const seen = await filterByDepartment(mgrIT, [taskOfNet], (t) => t.assignee_id);
    expect(seen.map((t) => t.id)).toEqual(["t-net"]);
    expect(await canEditProject(mgrIT, { id: "p5", manager_id: null, managers: [], departments: [{ department_id: "IT-NET" }] })).toBe(true);
    expect(await canManageTask(mgrIT, taskOfNet, null)).toBe(true);
  });

  it("does not reach sideways or upwards", async () => {
    expect(await filterByDepartment(hrManager, [taskOfNet], (t) => t.assignee_id)).toEqual([]);
    expect(await canEditProject(hrManager, { id: "p5", manager_id: null, managers: [], departments: [{ department_id: "IT-NET" }] })).toBe(false);
  });

  it("myDepartmentScope lists the department and its sub-units (codes and ids)", async () => {
    expect([...(await myDepartmentScope(mgrIT))].sort()).toEqual(["d-it", "d-it-net", "it", "it-net"]);
  });
});
