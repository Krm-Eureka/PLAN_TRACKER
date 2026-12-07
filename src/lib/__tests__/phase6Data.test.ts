import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * เฟส 6: ข้อมูลสองแหล่ง / race condition / วนลูป
 */
const h = vi.hoisted(() => {
  const db = {
    task: { findUnique: vi.fn(), update: vi.fn(async () => ({})), findMany: vi.fn(async () => []) },
    plan: { findUnique: vi.fn(), update: vi.fn(async () => ({})), delete: vi.fn(async () => ({})) },
    project: { findFirst: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(async () => []), update: vi.fn(async () => ({})) },
    user: { findMany: vi.fn() },
    customer: { findUnique: vi.fn(), create: vi.fn() },
    taskAssignee: { deleteMany: vi.fn(async () => ({})), createMany: vi.fn(async () => ({})) },
    planMember: { deleteMany: vi.fn(async () => ({})), createMany: vi.fn(async () => ({})) },
    notification: { create: vi.fn(), createMany: vi.fn() },
    department: { findMany: vi.fn(async () => []) },
    $queryRaw: vi.fn(async () => []),
    $transaction: vi.fn(),
  };
  return { db, events: [] as string[] };
});

vi.mock("@/lib/prisma", () => ({ prisma: h.db }));
vi.mock("@/app/api/auth/[...nextauth]/route", () => ({ authOptions: {} }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/logger", () => ({ audit: vi.fn(async () => {}), logActivity: vi.fn(async () => {}) }));
vi.mock("@/lib/permissions", () => ({
  // บัญชีในเทสต์นี้ active เสมอ
  isActiveContext: vi.fn((c: unknown) => Boolean(c)),
  getSessionContext: vi.fn(async () => ({ id: "u-me", token: "", email: "me@co.th", department: "IT", role_system: "admin", isAdmin: true })),
  getRolePermissions: vi.fn(async () => ({ viewScope: "GLOBAL", projectEditScope: "GLOBAL", taskEditScope: "GLOBAL", userManageScope: "GLOBAL" })),
  canEditTaskById: vi.fn(async () => true),
  getProjectAccess: vi.fn(async () => ({ all: true })),
  invalidateProjectAccessCache: vi.fn(),
  assigneeIdsOf: (raw: unknown) => String(raw ?? "").toLowerCase().split(",").map((s) => s.trim()).filter(Boolean),
}));

import { NextRequest } from "next/server";
import { addTaskAssignees, updatePlanCompanions } from "@/lib/assignmentSync";
import { POST as leavePlan } from "@/app/api/plans/[id]/leave/route";
import { DELETE as deletePlan } from "@/app/api/plans/[id]/route";
import { POST as createCustomer } from "@/app/api/customers/route";
import { resolveProjectRelations } from "@/lib/projectRelations";
import { findParentCycles } from "@/utils/taskTree";
import { nextTaskOrder } from "@/utils/taskOrder";
import { updateProjectAndParentTasks } from "@/lib/taskUpdater";
import { calculateTaskProgress } from "@/utils/status";

const users = [
  { id: "u-me", email: "me@co.th", name_en: "Me", name_th: "" },
  { id: "u-a", email: "a@co.th", name_en: "Alice", name_th: "" },
  { id: "u-b", email: "b@co.th", name_en: "Bob", name_th: "" },
];
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const post = (body: unknown = {}) => new NextRequest("http://localhost/api/x", { method: "POST", body: JSON.stringify(body) });

beforeEach(() => {
  vi.clearAllMocks();
  h.events.length = 0;
  h.db.$queryRaw.mockImplementation(async () => {
    h.events.push("lock");
    return [];
  });
  h.db.$transaction.mockImplementation(async (fn: (tx: typeof h.db) => unknown) => fn(h.db));
  h.db.user.findMany.mockImplementation(async ({ where }: { where: any }) => {
    const ids: string[] = where?.id?.in ?? where?.OR?.[0]?.id?.in ?? [];
    const emails: string[] = (where?.OR?.[1]?.email?.in ?? []).map((e: string) => e.toLowerCase());
    return users.filter((u) => ids.includes(u.id) || emails.includes(u.email));
  });
});

describe("addTaskAssignees (plan → task)", () => {
  it("locks the task row, appends only new people, never removes, and syncs TaskAssignee", async () => {
    h.db.task.findUnique.mockImplementation(async () => {
      h.events.push("read");
      return { assignee_id: "u-me, b@co.th" }; // legacy email kept as is
    });
    const added = await addTaskAssignees("t1", ["u-a", "u-me", "ghost"]);
    expect(added).toEqual(["u-a"]);
    expect(h.events.slice(0, 2)).toEqual(["lock", "read"]); // read happens after the lock
    expect(h.db.task.update).toHaveBeenCalledWith({
      where: { id: "t1" },
      data: { assignee_id: "u-me, b@co.th, u-a", assignee_name: "Me, b@co.th, Alice" },
    });
    // TaskAssignee gets every real person, including the one stored by email
    expect(h.db.taskAssignee.createMany).toHaveBeenCalledWith({
      data: ["u-me", "u-b", "u-a"].map((user_id) => ({ task_id: "t1", user_id })),
      skipDuplicates: true,
    });
  });

  it("does nothing when everyone is already assigned", async () => {
    h.db.task.findUnique.mockResolvedValue({ assignee_id: "u-a" });
    expect(await addTaskAssignees("t1", ["u-a"])).toEqual([]);
    expect(h.db.task.update).not.toHaveBeenCalled();
  });
});

describe("updatePlanCompanions", () => {
  it("re-reads under a lock so a concurrent join is not lost, and syncs PlanMember (owner included)", async () => {
    // คนอื่น join ไปแล้วระหว่างที่เรากำลังจะ join → ค่าที่อ่านใต้ล็อกมี u-b อยู่แล้ว
    h.db.plan.findUnique.mockResolvedValue({ user_id: "u-owner", companions: "u-b" });
    const r = await updatePlanCompanions("pl1", (cur) => [...cur, "u-a"]);
    expect(r).toEqual({ before: ["u-b"], after: ["u-b", "u-a"] });
    expect(h.db.plan.update).toHaveBeenCalledWith({ where: { id: "pl1" }, data: { companions: "u-b, u-a" } });
    expect(h.db.$queryRaw).toHaveBeenCalled();
    expect(h.db.planMember.deleteMany).toHaveBeenCalled();
  });
});

describe("leaving or deleting a plan keeps task assignments", () => {
  it("leave removes you from the plan only", async () => {
    h.db.plan.findUnique.mockResolvedValue({ id: "pl1", user_id: "u-owner", companions: "u-me, u-a", task_id: "t1" });
    const res = await leavePlan(post(), params("pl1"));
    expect(res.status).toBe(200);
    expect(h.db.plan.update).toHaveBeenCalledWith({ where: { id: "pl1" }, data: { companions: "u-a" } });
    expect(h.db.task.update).not.toHaveBeenCalled();
  });

  it("deleting a plan linked to a task does not unassign anyone", async () => {
    h.db.plan.findUnique.mockResolvedValue({ id: "pl1", user_id: "u-me", companions: "u-a", task_id: "t1" });
    const res = await deletePlan(new NextRequest("http://localhost/api/x", { method: "DELETE" }), params("pl1"));
    expect(res.status).toBe(200);
    expect(h.db.plan.delete).toHaveBeenCalled();
    expect(h.db.task.update).not.toHaveBeenCalled();
  });
});

describe("unique races answer 409, not 500", () => {
  it("customer created by someone else a moment ago", async () => {
    h.db.customer.findUnique.mockResolvedValue(null);
    h.db.customer.create.mockRejectedValue(
      Object.assign(new Error("Unique constraint failed"), { code: "P2002", meta: { modelName: "Customer", driverAdapterError: { cause: { constraint: { fields: ["normalized_name"] } } } } })
    );
    const res = await createCustomer(post({ name_en: "ACME Co., Ltd." }));
    expect(res.status).toBe(409);
  });
});

describe("referenced (parent) project cycles", () => {
  it("rejects A → B when B already points back to A", async () => {
    h.db.project.findFirst.mockResolvedValue({ id: "B" });
    h.db.project.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) =>
      ({ B: { parent_project_id: "A" }, A: { parent_project_id: null } } as Record<string, { parent_project_id: string | null }>)[where.id] ?? null
    );
    expect((await resolveProjectRelations({ parent_project_id: "B" }, "A")).error).toMatch(/circular/);
    expect((await resolveProjectRelations({ parent_project_id: "B" }, "C")).parentProjectId).toBe("B");
  });
});

describe("findParentCycles (data-health)", () => {
  it("finds each loop once and ignores normal trees", () => {
    const rows = [
      { id: "root", parent_task_id: null },
      { id: "child", parent_task_id: "root" },
      { id: "a", parent_task_id: "b" },
      { id: "b", parent_task_id: "a" },
      { id: "x", parent_task_id: "x" },
      { id: "tail", parent_task_id: "a" },
    ];
    const cycles = findParentCycles(rows).map((c) => [...c].sort());
    expect(cycles).toEqual([["a", "b"], ["x"]]);
  });
});

describe("nextTaskOrder", () => {
  const tasks = [
    { id: "1", parent_task_id: null, task_order: "1" },
    { id: "3", parent_task_id: null, task_order: "3" }, // task "2" was deleted
    { id: "3a", parent_task_id: "3", task_order: "3.1" },
    { id: "3c", parent_task_id: "3", task_order: "3.3" },
  ];
  it("uses the highest sibling number + 1 (not count + 1)", () => {
    expect(nextTaskOrder(tasks, null)).toBe("4");
    expect(nextTaskOrder(tasks, "3")).toBe("3.4");
    expect(nextTaskOrder(tasks, "1")).toBe("1.1");
    expect(nextTaskOrder([], null)).toBe("1");
  });
});

describe("looped parent data no longer breaks progress", () => {
  const looped = [
    { id: "root", parent_task_id: null, status: "In Progress", percent_complete: "50", project_id: "p1", update_date: null, custom_data: {} },
    { id: "a", parent_task_id: "b", status: "In Progress", percent_complete: "20", project_id: "p1", update_date: null, custom_data: {} },
    { id: "b", parent_task_id: "a", status: "To Do", percent_complete: "0", project_id: "p1", update_date: null, custom_data: {} },
  ];

  it("server recompute finishes and still updates the project", async () => {
    h.db.task.findMany.mockResolvedValue(looped as never);
    h.db.project.findFirst.mockResolvedValue({ id: "p1", status: "In Progress" });
    await updateProjectAndParentTasks("p1");
    expect(h.db.project.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "p1" } }));
  });

  it("Gantt progress for a task inside a loop returns instead of overflowing", () => {
    expect(() => calculateTaskProgress(looped[1] as never, looped as never)).not.toThrow();
  });
});
