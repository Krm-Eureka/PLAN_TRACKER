import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Route tests สำหรับเฟส 3 (IDOR / validation) — mock DB และสิทธิ์
 *  - PUT /api/tasks/[id]: ผู้รับงานแก้ได้เฉพาะสถานะ/ความคืบหน้า, ผู้รับผิดชอบหลายคน, งานแม่ต่างโปรเจกต์
 *  - POST /api/projects/bulk-managers: กติกาเดียวกับ PUT โปรเจกต์
 *  - PUT /api/plans/[id], POST /api/plans/[id]/join
 *  - POST /api/tasks/[id]/comments: แจ้งเตือน mention เฉพาะคนที่เห็นงาน
 *  - /api/notifications ไม่มี POST แล้ว
 */
const h = vi.hoisted(() => {
  const db = {
    task: {
      findUnique: vi.fn(),
      update: vi.fn(async () => ({})),
      count: vi.fn(async () => 0),
    },
    project: { findFirst: vi.fn(), findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn(async () => ({})) },
    user: { findMany: vi.fn() },
    notification: { createMany: vi.fn(async () => ({ count: 0 })), create: vi.fn(async () => ({})) },
    plan: { findUnique: vi.fn(), update: vi.fn(async () => ({})), findMany: vi.fn(async () => []) },
    taskComment: { create: vi.fn(async ({ data }: { data: unknown }) => data) },
    projectManager: { deleteMany: vi.fn(), createMany: vi.fn() },
    taskAssignee: { deleteMany: vi.fn(async () => ({})), createMany: vi.fn(async () => ({})) },
    planMember: { deleteMany: vi.fn(async () => ({})), createMany: vi.fn(async () => ({})) },
    $queryRaw: vi.fn(async () => []),
    $transaction: vi.fn(),
  };
  db.$transaction.mockImplementation(async (fn: (tx: typeof db) => unknown) => fn(db));
  return {
    db,
    ctx: { current: null as null | Record<string, unknown> },
    perms: { projectEditScope: "DEPT", viewScope: "DEPT", taskEditScope: "DEPT", userManageScope: "NONE" },
    canManage: vi.fn(async () => true),
    canEditProject: vi.fn(async () => true),
    canViewTask: vi.fn(async (_ctx?: { id: string }, _taskId?: string) => true),
    access: { all: false as boolean, ids: new Set<string>() },
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: h.db }));
vi.mock("@/app/api/auth/[...nextauth]/route", () => ({ authOptions: {} }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/lib/logger", () => ({ audit: vi.fn(async () => {}), logActivity: vi.fn(async () => {}), changedFields: () => ({}) }));
vi.mock("@/lib/taskUpdater", () => ({ updateProjectAndParentTasks: vi.fn(async () => {}) }));
vi.mock("@/lib/permissions", async (orig) => {
  const real = await orig<typeof import("@/lib/permissions")>();
  return {
    getSessionContext: vi.fn(async () => h.ctx.current),
    isActiveContext: real.isActiveContext,
    getRolePermissions: vi.fn(async () => h.perms),
    canEditTask: vi.fn(async () => true),
    canManageTask: h.canManage,
    canEditProject: h.canEditProject,
    canViewTask: h.canViewTask,
    canEditTaskById: vi.fn(async () => true),
    getProjectAccess: vi.fn(async () => h.access),
    invalidateProjectAccessCache: vi.fn(),
    projectManagerIds: real.projectManagerIds,
    assigneeIdsOf: real.assigneeIdsOf,
    sessionContextForUser: real.sessionContextForUser,
  };
});

import { NextRequest } from "next/server";
import { PUT as putTask } from "@/app/api/tasks/[id]/route";
import { POST as bulkManagers } from "@/app/api/projects/bulk-managers/route";
import { PUT as putPlan } from "@/app/api/plans/[id]/route";
import { POST as joinPlan } from "@/app/api/plans/[id]/join/route";
import { POST as postComment } from "@/app/api/tasks/[id]/comments/route";
import * as notificationsRoute from "@/app/api/notifications/route";

const me = { id: "u-me", token: "", email: "me@co.th", name_en: "Me", department: "IT", role_system: "member", isAdmin: false };
const req = (method: string, body: unknown) =>
  new NextRequest("http://localhost/api/x", { method, body: JSON.stringify(body), headers: { "content-type": "application/json" } });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

const existingTask = {
  id: "t1",
  project_id: "p1",
  task_name: "Wiring",
  description: "",
  assignee_id: "u-me",
  assignee_name: "Me",
  start_date: "2026-12-01",
  due_date: "2026-12-10",
  priority: "High",
  parent_task_id: null,
  custom_data: {},
  status: "To Do",
  percent_complete: "0",
  update_date: null,
};
const fullForm = {
  project_id: "p1",
  task_name: "Wiring",
  description: "",
  assignee_id: ["u-me"],
  start_date: "2026-12-01",
  due_date: "2026-12-10",
  priority: "High",
  parent_task_id: null,
  custom_data: {},
};
const users = [
  { id: "u-me", name_en: "Me", name_th: "", email: "me@co.th" },
  { id: "u-a", name_en: "Alice", name_th: "", email: "a@co.th" },
  { id: "u-b", name_en: "Bob", name_th: "", email: "b@co.th" },
];

beforeEach(() => {
  vi.clearAllMocks();
  h.ctx.current = me;
  h.perms.projectEditScope = "DEPT";
  h.perms.viewScope = "DEPT";
  h.canManage.mockResolvedValue(true);
  h.canEditProject.mockResolvedValue(true);
  h.canViewTask.mockResolvedValue(true);
  h.access = { all: false, ids: new Set() };
  h.db.$transaction.mockImplementation(async (fn: (tx: typeof h.db) => unknown) => fn(h.db));
  h.db.project.findFirst.mockResolvedValue({ id: "p1", project_code: "26M001", manager_id: "u-pm" });
  h.db.task.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) =>
    where.id === "t1" ? existingTask : where.id === "t-other" ? { id: "t-other", project_id: "p2", parent_task_id: null } : null
  );
  // where.id.in (resolveAssignees) หรือ where.OR[{ id: { in } }, { email: { in } }] (assignmentSync)
  h.db.user.findMany.mockImplementation(async ({ where }: { where: any }) => {
    const ids: string[] = where?.id?.in ?? where?.OR?.[0]?.id?.in ?? [];
    const emails: string[] = (where?.OR?.[1]?.email?.in ?? []).map((e: string) => e.toLowerCase());
    return users.filter((u) => ids.includes(u.id) || emails.includes(u.email.toLowerCase()));
  });
});

describe("PUT /api/tasks/[id]", () => {
  it("an assignee (not PM/head) cannot move their own due date", async () => {
    h.canManage.mockResolvedValue(false);
    const res = await putTask(req("PUT", { ...fullForm, due_date: "2026-12-31", status: "In Progress" }), params("t1"));
    expect(res.status).toBe(403);
    expect((await res.json()).message).toContain("due_date");
    expect(h.db.task.update).not.toHaveBeenCalled();
  });

  it("an assignee can still change status / progress from the full edit form", async () => {
    h.canManage.mockResolvedValue(false);
    const res = await putTask(req("PUT", { ...fullForm, status: "In Progress", percent_complete: 40 }), params("t1"));
    expect(res.status).toBe(200);
    expect(h.db.task.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "In Progress", percent_complete: "40" }) })
    );
  });

  it("several assignees get real names and every new assignee is notified", async () => {
    const res = await putTask(req("PUT", { ...fullForm, assignee_id: ["u-me", "u-a", "u-b", "u-ghost"] }), params("t1"));
    expect(res.status).toBe(200);
    const data = (h.db.task.update.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data;
    expect(data.assignee_id).toBe("u-me, u-a, u-b");
    expect(data.assignee_name).toBe("Me, Alice, Bob");
    const notified = (h.db.notification.createMany.mock.calls[0] as unknown as [{ data: { user_id: string }[] }])[0].data.map((n) => n.user_id);
    expect(notified).toEqual(["u-a", "u-b"]);
  });

  it("leaving out assignee_id does not touch the assignees at all (no stale overwrite)", async () => {
    const { assignee_id: _omit, ...noAssignee } = fullForm;
    void _omit;
    await putTask(req("PUT", { ...noAssignee, status: "In Progress" }), params("t1"));
    const data = (h.db.task.update.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data;
    expect(data).not.toHaveProperty("assignee_id");
    expect(data).not.toHaveProperty("assignee_name");
    expect(h.db.taskAssignee.deleteMany).not.toHaveBeenCalled();
  });

  it("writes run under a row lock and keep TaskAssignee in sync", async () => {
    await putTask(req("PUT", { ...fullForm, assignee_id: ["u-me", "u-a"] }), params("t1"));
    expect(h.db.$queryRaw).toHaveBeenCalled();
    expect(h.db.taskAssignee.createMany).toHaveBeenCalledWith({
      data: [
        { task_id: "t1", user_id: "u-me" },
        { task_id: "t1", user_id: "u-a" },
      ],
      skipDuplicates: true,
    });
  });

  it("a parent task from another project is rejected", async () => {
    const res = await putTask(req("PUT", { ...fullForm, parent_task_id: "t-other" }), params("t1"));
    expect(res.status).toBe(400);
    expect(h.db.task.update).not.toHaveBeenCalled();
  });
});

describe("POST /api/projects/bulk-managers", () => {
  const project = (managers: string[]) => ({
    id: "p1",
    project_code: "26M001",
    project_name: "Line",
    manager_id: managers[0] || null,
    department: "IT",
    managers: managers.map((user_id) => ({ user_id })),
    departments: [{ department_id: "IT" }],
  });

  it("a department head who is not a responsible person cannot replace managers", async () => {
    h.db.project.findMany.mockResolvedValue([project(["u-pm"])]);
    const res = await bulkManagers(req("POST", { projectIds: ["p1"], managerIds: ["u-a"], mode: "replace" }));
    expect((await res.json()).data).toEqual({ updated: 0, skipped: ["26M001"], missing: 0 });
    expect(h.db.projectManager.deleteMany).not.toHaveBeenCalled();
  });

  it("a current responsible person (or GLOBAL) can", async () => {
    h.db.project.findMany.mockResolvedValue([project(["u-me"])]);
    const res = await bulkManagers(req("POST", { projectIds: ["p1"], managerIds: ["u-a"], mode: "add" }));
    expect((await res.json()).data.updated).toBe(1);
  });
});

describe("plans", () => {
  const plan = (over: Record<string, unknown> = {}) => ({
    id: "pl1",
    user_id: "u-owner",
    companions: "u-me",
    project_id: null,
    task_id: null,
    location: "Site A",
    ...over,
  });

  it("a companion cannot change the companion list", async () => {
    h.db.plan.findUnique.mockResolvedValue(plan());
    const res = await putPlan(req("PUT", { companions: "u-me, u-a" }), params("pl1"));
    expect(res.status).toBe(403);
    expect(h.db.plan.update).not.toHaveBeenCalled();
  });

  it("a companion can still edit the plan details", async () => {
    h.db.plan.findUnique.mockResolvedValue(plan());
    const res = await putPlan(req("PUT", { location: "Site B", companions: "u-me" }), params("pl1"));
    expect(res.status).toBe(200);
  });

  it("the owner can; unknown people are dropped instead of failing after save", async () => {
    h.db.plan.findUnique.mockResolvedValue(plan({ user_id: "u-me", companions: "" }));
    const res = await putPlan(req("PUT", { companions: "u-a, u-ghost" }), params("pl1"));
    expect(res.status).toBe(200);
    expect(h.db.plan.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ companions: "u-a" }) }));
    const notified = (h.db.notification.createMany.mock.calls[0] as unknown as [{ data: { user_id: string }[] }])[0].data.map((n) => n.user_id);
    expect(notified).toEqual(["u-a"]);
  });

  it("linking a project that does not exist is a 400, not a 500 after saving", async () => {
    h.db.plan.findUnique.mockResolvedValue(plan({ user_id: "u-me" }));
    h.db.project.findUnique.mockResolvedValue(null);
    const res = await putPlan(req("PUT", { project_id: "nope" }), params("pl1"));
    expect(res.status).toBe(400);
    expect(h.db.plan.update).not.toHaveBeenCalled();
  });

  it("cannot join a plan you cannot see", async () => {
    h.perms.viewScope = "OWNED";
    h.db.user.findMany.mockResolvedValue([{ id: "u-me", department_id: "IT" }, { id: "u-owner", department_id: "HR" }]);
    h.db.plan.findUnique.mockResolvedValue(plan({ companions: "", project_id: "p-hr" }));
    const res = await joinPlan(req("POST", {}), params("pl1"));
    expect(res.status).toBe(404);
    expect(h.db.plan.update).not.toHaveBeenCalled();
  });

  it("can join a visible plan (same project)", async () => {
    h.perms.viewScope = "OWNED";
    h.access = { all: false, ids: new Set(["p1"]) };
    h.db.user.findMany.mockResolvedValue([{ id: "u-me", department_id: "IT" }]);
    h.db.plan.findUnique.mockResolvedValue(plan({ companions: "", project_id: "p1" }));
    const res = await joinPlan(req("POST", {}), params("pl1"));
    expect(res.status).toBe(200);
    expect(h.db.plan.update).toHaveBeenCalled();
  });
});

describe("POST /api/tasks/[id]/comments", () => {
  it("only people who can see the task get a mention notification", async () => {
    h.db.user.findMany.mockResolvedValue([
      { id: "u-a", email: "a@co.th", role_system: "member", department_id: "IT" },
      { id: "u-hr", email: "hr@co.th", role_system: "member", department_id: "HR" },
    ]);
    h.canViewTask.mockImplementation(async (c?: { id: string }) => c?.id !== "u-hr");
    const res = await postComment(req("POST", { content: "check this @Alice @HR", mentions: ["u-a", "u-hr"] }), params("t1"));
    expect(res.status).toBe(200);
    const to = (h.db.notification.create.mock.calls as unknown as [{ data: { user_id: string } }][]).map((c) => c[0].data.user_id);
    expect(to).toEqual(["u-a"]);
  });
});

describe("/api/notifications", () => {
  it("no longer lets anyone create notifications for other people", () => {
    expect("POST" in notificationsRoute).toBe(false);
  });
});
