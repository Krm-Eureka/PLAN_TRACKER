import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * เฟส 5: วันที่ / timezone / reschedule / ความคืบหน้า — ทดสอบผ่าน route และคำสั่ง LINE จริง (mock DB)
 */
const h = vi.hoisted(() => {
  const db = {
    task: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn(async (a: unknown) => a), count: vi.fn(async () => 0) },
    project: { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn(async (a: unknown) => a) },
    user: { findMany: vi.fn(async () => []) },
    notification: { createMany: vi.fn() },
    taskAssignee: { deleteMany: vi.fn(async () => ({})), createMany: vi.fn(async () => ({})) },
    $queryRaw: vi.fn(async () => []),
    $transaction: vi.fn(),
  };
  // array ของ operation (reschedule) หรือ function (interactive transaction)
  db.$transaction.mockImplementation(async (arg: unknown) =>
    typeof arg === "function" ? (arg as (tx: typeof db) => unknown)(db) : Promise.all(arg as unknown[])
  );
  return { db, recompute: vi.fn(async () => {}), statusCore: vi.fn() };
});

vi.mock("@/lib/prisma", () => ({ prisma: h.db }));
vi.mock("@/app/api/auth/[...nextauth]/route", () => ({ authOptions: {} }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/lib/logger", () => ({ audit: vi.fn(async () => {}), logActivity: vi.fn(async () => {}), changedFields: () => ({}) }));
vi.mock("@/lib/taskUpdater", () => ({ updateProjectAndParentTasks: h.recompute }));
vi.mock("@/lib/taskStatusService", () => ({ updateTaskStatusCore: h.statusCore }));
vi.mock("@/lib/issueService", () => ({ updateProjectIssueStatus: vi.fn() }));
vi.mock("@/lib/permissions", async (orig) => {
  const real = await orig<typeof import("@/lib/permissions")>();
  return {
    getSessionContext: vi.fn(async () => ({ id: "u-pm", token: "", email: "pm@co.th", department: "IT", division: "", role_system: "manager", isAdmin: false })),
    canEditTask: vi.fn(async () => true),
    canManageTask: vi.fn(async () => true),
    canEditProject: vi.fn(async () => true),
    getProjectAccess: vi.fn(async () => ({ all: true })),
    assigneeIdsOf: real.assigneeIdsOf,
  };
});

import { NextRequest } from "next/server";
import { PUT as putTask } from "@/app/api/tasks/[id]/route";
import { PUT as reschedule } from "@/app/api/projects/reschedule/route";
import { myTasksText, progressText } from "@/lib/lineCommands";

const req = (body: unknown) => new NextRequest("http://localhost/api/x", { method: "PUT", body: JSON.stringify(body) });
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const ctx = { id: "u-tech", token: "", email: "t@co.th", department: "IT", division: "", role_system: "member", isAdmin: false };
const task = (over: Record<string, unknown> = {}) => ({
  id: "t1",
  project_id: "p1",
  task_name: "Wiring",
  description: "",
  assignee_id: "u-tech",
  assignee_name: "Tech",
  start_date: "2026-12-01",
  due_date: "2026-12-10",
  priority: "High",
  parent_task_id: null,
  custom_data: {},
  status: "In Progress",
  percent_complete: "40",
  update_date: null,
  project: { project_code: "26M001", project_name: "Line" },
  ...over,
});
const updateData = () => (h.db.task.update.mock.calls.at(-1) as unknown as [{ data: Record<string, unknown> }])[0].data;

beforeEach(() => {
  vi.clearAllMocks();
  h.db.$transaction.mockImplementation(async (arg: unknown) =>
    typeof arg === "function" ? (arg as (tx: typeof h.db) => unknown)(h.db) : Promise.all(arg as unknown[])
  );
  h.db.task.count.mockResolvedValue(0);
  h.db.project.findFirst.mockResolvedValue({ id: "p1", project_code: "26M001" });
  h.db.task.findUnique.mockResolvedValue(task());
});
afterEach(() => vi.useRealTimers());

describe("PUT /api/tasks/[id] progress rules", () => {
  it("100% from the web marks the task Done with today's Thai date (even at 01:00)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-11T01:00:00+07:00"));
    const res = await putTask(req({ status: "In Progress", percent_complete: 100 }), params("t1"));
    expect(res.status).toBe(200);
    expect(updateData()).toMatchObject({ status: "Done", percent_complete: "100", update_date: "2026-12-11", is_delay: true });
  });

  it("a parent task's status cannot be changed directly (it comes from sub-tasks)", async () => {
    h.db.task.count.mockResolvedValue(2);
    const res = await putTask(req({ status: "Done" }), params("t1"));
    expect(res.status).toBe(400);
    expect(h.db.task.update).not.toHaveBeenCalled();
  });

  it("editing a parent's other fields leaves its derived status/percent alone", async () => {
    h.db.task.count.mockResolvedValue(2);
    const res = await putTask(req({ status: "In Progress", percent_complete: 90, task_name: "Wiring (all)" }), params("t1"));
    expect(res.status).toBe(200);
    expect(updateData()).not.toHaveProperty("status");
    expect(updateData()).not.toHaveProperty("percent_complete");
  });
});

describe("PUT /api/projects/reschedule", () => {
  beforeEach(() => {
    h.db.project.findUnique.mockResolvedValue({ id: "p1", project_code: "26M001", start_date: "2026-12-01", end_date: "10/12/2026" });
    h.db.task.findMany.mockResolvedValue([
      { id: "a", status: "In Progress", start_date: "05/12/2026", due_date: "2026-12-08" },
      { id: "b", status: "Canceled", start_date: "2026-12-01", due_date: "2026-12-02" },
      { id: "c", status: "Completed", start_date: "2026-12-01", due_date: "2026-12-02" },
    ]);
  });

  it("shifts legacy DD/MM dates correctly, skips every Done/Cancel spelling, then recomputes", async () => {
    const res = await reschedule(req({ project_id: "p1", mode: "shift_days", shift_days: 7 }));
    expect(res.status).toBe(200);
    const taskUpdates = h.db.task.update.mock.calls.map((c) => c[0] as { where: { id: string }; data: Record<string, string> });
    expect(taskUpdates).toEqual([{ where: { id: "a" }, data: { start_date: "2026-12-12", due_date: "2026-12-15" } }]);
    expect(h.db.project.update).toHaveBeenCalledWith({ where: { id: "p1" }, data: { start_date: "2026-12-08", end_date: "2026-12-17" } });
    expect(h.recompute).toHaveBeenCalledWith("p1");
  });

  it("loads tasks stored under the project code as well as the id", async () => {
    await reschedule(req({ project_id: "p1", mode: "shift_days", shift_days: 1 }));
    expect(h.db.task.findMany).toHaveBeenCalledWith({ where: { project_id: { in: ["p1", "26M001"] } } });
  });

  it("set_end_date works from a legacy DD/MM end date", async () => {
    await reschedule(req({ project_id: "p1", mode: "set_end_date", new_end_date: "2026-12-20" }));
    const a = h.db.task.update.mock.calls.map((c) => c[0] as { data: Record<string, string> })[0];
    expect(a.data).toEqual({ start_date: "2026-12-15", due_date: "2026-12-18" }); // +10 days
  });
});

describe("LINE commands follow the web rules", () => {
  it("'งานเลยกำหนด' uses the 09:00-next-day rule in Thai time", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    h.db.task.findMany.mockResolvedValue([task({ due_date: "2026-12-10" })]);
    vi.setSystemTime(new Date("2026-12-11T08:00:00+07:00"));
    expect(await myTasksText(ctx, "overdue")).toContain("ไม่มีงานที่เลยกำหนด");
    vi.setSystemTime(new Date("2026-12-11T09:30:00+07:00"));
    expect(await myTasksText(ctx, "overdue")).toContain("งานที่เลยกำหนด (1)");
  });

  it("'อัปเดต' on a To Do task moves it to In Progress and records delay like the web", async () => {
    h.db.task.findMany.mockResolvedValue([task({ status: "To Do", percent_complete: "0" })]);
    h.db.project.findUnique.mockResolvedValue({ id: "p1" });
    const reply = await progressText(ctx, "26M001", null, 30);
    expect(reply).toContain("30%");
    expect(updateData()).toMatchObject({ percent_complete: "30", status: "In Progress" });
    expect(updateData()).toHaveProperty("is_delay");
  });

  it("'อัปเดต' refuses a parent task (progress comes from sub-tasks)", async () => {
    h.db.task.findMany.mockResolvedValue([task()]);
    h.db.project.findUnique.mockResolvedValue({ id: "p1" });
    h.db.task.count.mockResolvedValue(3);
    expect(await progressText(ctx, "26M001", null, 50)).toContain("งานหลัก");
    expect(h.db.task.update).not.toHaveBeenCalled();
  });
});
