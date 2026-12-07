import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * - search: สิทธิ์อยู่ใน where ก่อน take
 * - PUT /api/tasks/reorder: ใช้ canManageTask, id ต้องมีจริง
 * - PUT /api/plans/[id]: เปลี่ยน task ที่ผูก → เจ้าของ + ผู้ร่วมเป็นผู้รับผิดชอบ task ใหม่
 */
const h = vi.hoisted(() => {
  const db = {
    task: { findMany: vi.fn(async (): Promise<unknown[]> => []), update: vi.fn(async () => ({})) },
    project: { findMany: vi.fn(async (): Promise<unknown[]> => []) },
    user: { findMany: vi.fn(async (): Promise<unknown[]> => []) },
    plan: { findUnique: vi.fn(), update: vi.fn(async () => ({})) },
    notification: { createMany: vi.fn(async () => ({ count: 0 })) },
    $transaction: vi.fn(async (ops: unknown) => (Array.isArray(ops) ? Promise.all(ops) : ops)),
  };
  return {
    db,
    ctx: {
      current: { id: "u-me", token: "", email: "me@co.th", department: "IT", role_system: "member", isAdmin: false } as Record<
        string,
        unknown
      > | null,
    },
    perms: { viewScope: "DEPT", projectEditScope: "DEPT", taskEditScope: "DEPT", userManageScope: "NONE" },
    access: { all: false, ids: new Set<string>(["p1", "26M001"]) } as { all: boolean; ids?: Set<string> },
    scope: new Set<string>(["it", "it-net"]),
    canManage: vi.fn(async () => true),
    canEdit: vi.fn(async () => true),
    addAssignees: vi.fn(async (_taskId: string, ids: string[]) => ids),
    companions: vi.fn(),
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: h.db }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/app/api/auth/[...nextauth]/route", () => ({ authOptions: {} }));
vi.mock("@/lib/logger", () => ({ audit: vi.fn(async () => {}), changedFields: () => ({}) }));
vi.mock("@/lib/rateLimitGuard", () => ({ enforceRateLimit: vi.fn(async () => null) }));
vi.mock("@/lib/planAccess", () => ({ cleanPlanRefs: vi.fn(async () => ({ ok: true })) }));
vi.mock("@/lib/assignmentSync", async (orig) => {
  const real = await orig<typeof import("@/lib/assignmentSync")>();
  return { ...real, addTaskAssignees: h.addAssignees, updatePlanCompanions: h.companions };
});
vi.mock("@/lib/permissions", async (orig) => {
  const real = await orig<typeof import("@/lib/permissions")>();
  return {
    ...real,
    getSessionContext: vi.fn(async () => h.ctx.current),
    getRolePermissions: vi.fn(async () => h.perms),
    getProjectAccess: vi.fn(async () => h.access),
    myDepartmentScope: vi.fn(async () => h.scope),
    canManageTask: h.canManage,
    canEditTask: h.canEdit,
    canEditTaskById: vi.fn(async () => true),
    // กรองซ้ำหลัง query — ทดสอบแยกใน permissions.test.ts
    filterProjectsByDepartment: vi.fn(async (_c: unknown, rows: unknown[]) => rows),
    filterByDepartment: vi.fn(async (_c: unknown, rows: unknown[]) => rows),
  };
});

import { searchScope, searchVisible } from "@/lib/searchService";
import { PUT as reorder } from "@/app/api/tasks/reorder/route";
import { PUT as putPlan } from "@/app/api/plans/[id]/route";
import type { SessionContext } from "@/lib/permissions";

const me = () => h.ctx.current as unknown as SessionContext;
const json = (method: string, body: unknown) =>
  new NextRequest("http://localhost/api/x", { method, body: JSON.stringify(body), headers: { "content-type": "application/json" } });

beforeEach(() => {
  vi.clearAllMocks();
  h.ctx.current = { id: "u-me", token: "", email: "me@co.th", department: "IT", role_system: "member", isAdmin: false };
  h.perms.viewScope = "DEPT";
  h.access = { all: false, ids: new Set(["p1", "26M001"]) };
  h.db.task.findMany.mockResolvedValue([]);
  h.db.project.findMany.mockResolvedValue([]);
  h.db.user.findMany.mockResolvedValue([]);
});

describe("search: permission scope is part of the DB query", () => {
  it("GLOBAL viewers are not restricted", async () => {
    h.perms.viewScope = "GLOBAL";
    expect(await searchScope(me())).toEqual({ project: {}, task: {} });
  });

  it("inactive accounts query nothing", async () => {
    h.ctx.current = { ...h.ctx.current, role_system: "pending" };
    await searchVisible(me(), "robot");
    expect(await searchScope(me())).toEqual({ project: null, task: null });
    expect(h.db.project.findMany).not.toHaveBeenCalled();
    expect(h.db.task.findMany).not.toHaveBeenCalled();
  });

  it("DEPT: visible projects; tasks assigned to me, to my department (incl. sub-units), or unassigned in visible projects", async () => {
    h.db.user.findMany.mockResolvedValue([
      { id: "u-me", department_id: "IT" },
      { id: "u-net", department_id: "IT-NET" },
      { id: "u-hr", department_id: "HR" },
    ]);
    const s = await searchScope(me());
    expect(s.project).toEqual({ id: { in: ["p1", "26M001"] } });
    expect(s.task).toEqual({
      OR: [
        { assignees: { some: { user_id: "u-me" } } },
        { assignees: { some: { user_id: { in: ["u-me", "u-net"] } } } },
        { AND: [{ OR: [{ assignee_id: null }, { assignee_id: "" }] }, { project_id: { in: ["p1", "26M001"] } }] },
      ],
    });
  });

  it("OWNED with no visible project: only my own tasks, no project query", async () => {
    h.perms.viewScope = "OWNED";
    h.access = { all: false, ids: new Set() };
    const s = await searchScope(me());
    expect(s).toEqual({ project: null, task: { OR: [{ assignees: { some: { user_id: "u-me" } } }] } });
  });

  it("the scope is applied before take", async () => {
    await searchVisible(me(), "  Robot ");
    const pArgs = (h.db.project.findMany.mock.calls[0] as unknown as [{ where: { AND: unknown[] }; take: number }])[0];
    expect(pArgs.where.AND[0]).toEqual({ id: { in: ["p1", "26M001"] } });
    expect(pArgs.where.AND[1]).toMatchObject({ OR: expect.arrayContaining([{ project_name: { contains: "robot", mode: "insensitive" } }]) });
    expect(pArgs.take).toBe(30);
    const tArgs = (h.db.task.findMany.mock.calls[0] as unknown as [{ where: { AND: unknown[] } }])[0];
    expect(tArgs.where.AND[0]).toHaveProperty("OR");
  });

  it("returns at most 5 of each", async () => {
    h.db.project.findMany.mockResolvedValue(Array.from({ length: 9 }, (_, i) => ({ id: `p${i}` })));
    h.db.task.findMany.mockResolvedValue(Array.from({ length: 9 }, (_, i) => ({ id: `t${i}` })));
    const r = await searchVisible(me(), "x");
    expect(r.projects).toHaveLength(5);
    expect(r.tasks).toHaveLength(5);
  });
});

describe("PUT /api/tasks/reorder", () => {
  const tasks = [
    { id: "t1", project_id: "p1", task_order: "1" },
    { id: "t2", project_id: "p1", task_order: "2" },
  ];

  it("checks canManageTask (not canEditTask) and saves", async () => {
    h.db.task.findMany.mockResolvedValue(tasks);
    h.db.project.findMany.mockResolvedValue([{ id: "p1", project_code: "26M001" }]);
    const res = await reorder(json("PUT", { updates: [{ id: "t1", task_order: "2" }, { id: "t2", task_order: "1" }] }));
    expect(res.status).toBe(200);
    expect(h.canManage).toHaveBeenCalledTimes(2);
    expect(h.canEdit).not.toHaveBeenCalled();
    expect(h.db.$transaction).toHaveBeenCalled();
  });

  it("an assignee who may only update progress cannot reorder (403)", async () => {
    h.db.task.findMany.mockResolvedValue([tasks[0]]);
    h.canManage.mockResolvedValueOnce(false);
    const res = await reorder(json("PUT", { updates: [{ id: "t1", task_order: "2" }] }));
    expect(res.status).toBe(403);
    expect(h.db.$transaction).not.toHaveBeenCalled();
  });

  it("unknown task ids → 404 before any write", async () => {
    h.db.task.findMany.mockResolvedValue([tasks[0]]);
    const res = await reorder(json("PUT", { updates: [{ id: "t1", task_order: "2" }, { id: "ghost", task_order: "1" }] }));
    expect(res.status).toBe(404);
    expect(h.canManage).not.toHaveBeenCalled();
    expect(h.db.$transaction).not.toHaveBeenCalled();
  });

  it("duplicate ids → 400", async () => {
    const res = await reorder(json("PUT", { updates: [{ id: "t1", task_order: "1" }, { id: "t1", task_order: "2" }] }));
    expect(res.status).toBe(400);
    expect(h.db.task.findMany).not.toHaveBeenCalled();
  });

  it("inactive accounts → 403", async () => {
    h.ctx.current = { ...h.ctx.current, role_system: "pending" };
    const res = await reorder(json("PUT", { updates: [{ id: "t1", task_order: "1" }] }));
    expect(res.status).toBe(403);
  });
});

describe("PUT /api/plans/[id] task link", () => {
  const params = { params: Promise.resolve({ id: "pl1" }) };
  const plan = { id: "pl1", user_id: "u-me", companions: "u-a,u-b", task_id: "t-old", project_id: null, location: "Site" };

  it("moving the plan to another task makes owner + companions assignees of the new task", async () => {
    h.db.plan.findUnique.mockResolvedValue(plan);
    const res = await putPlan(json("PUT", { task_id: "t-new" }), params);
    expect(res.status).toBe(200);
    expect(h.addAssignees).toHaveBeenCalledWith("t-new", ["u-me", "u-a", "u-b"]);
  });

  it("uses the updated companion list when both change", async () => {
    h.db.plan.findUnique.mockResolvedValue(plan);
    h.companions.mockResolvedValue({ before: ["u-a", "u-b"], after: ["u-a", "u-c"] });
    await putPlan(json("PUT", { task_id: "t-new", companions: "u-a,u-c" }), params);
    expect(h.addAssignees).toHaveBeenCalledWith("t-new", ["u-me", "u-a", "u-c"]);
  });

  it("same task: only newly added companions are added (unchanged behaviour)", async () => {
    h.db.plan.findUnique.mockResolvedValue(plan);
    h.companions.mockResolvedValue({ before: ["u-a", "u-b"], after: ["u-a", "u-b", "u-c"] });
    await putPlan(json("PUT", { companions: "u-a,u-b,u-c" }), params);
    expect(h.addAssignees).toHaveBeenCalledWith("t-old", ["u-c"]);
  });

  it("unlinking the task adds nobody", async () => {
    h.db.plan.findUnique.mockResolvedValue(plan);
    await putPlan(json("PUT", { task_id: null }), params);
    expect(h.addAssignees).not.toHaveBeenCalled();
  });
});
