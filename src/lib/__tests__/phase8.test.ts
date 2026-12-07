import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * เฟส 8: Activity Log / ข้อความ LINE / กติกาแก้งานจาก Gantt / zod ของคอมเมนต์
 */
const h = vi.hoisted(() => {
  const db = {
    task: { findUnique: vi.fn(), update: vi.fn(async () => ({})), count: vi.fn(async () => 0) },
    project: { findFirst: vi.fn() },
    plan: { findUnique: vi.fn(), update: vi.fn(async () => ({})) },
    planMember: { deleteMany: vi.fn(async () => ({})), createMany: vi.fn(async () => ({})) },
    user: { findMany: vi.fn(async () => []) },
    $queryRaw: vi.fn(async () => []),
    $transaction: vi.fn(),
  };
  return { db, audit: vi.fn(async (..._a: unknown[]) => {}), canManage: vi.fn(async () => true), recompute: vi.fn(async () => {}) };
});

vi.mock("@/lib/prisma", () => ({ prisma: h.db }));
vi.mock("@/app/api/auth/[...nextauth]/route", () => ({ authOptions: {} }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/taskUpdater", () => ({ updateProjectAndParentTasks: h.recompute }));
vi.mock("@/lib/logger", async (orig) => ({ ...(await orig<typeof import("@/lib/logger")>()), audit: h.audit }));
vi.mock("@/lib/permissions", () => ({
  // บัญชีในเทสต์นี้ active เสมอ
  isActiveContext: vi.fn((c: unknown) => Boolean(c)),
  getSessionContext: vi.fn(async () => ({ id: "u-me", token: "", email: "me@co.th", department: "IT", role_system: "member", isAdmin: false })),
  canEditTask: vi.fn(async () => true),
  canManageTask: h.canManage,
}));

import { NextRequest } from "next/server";
import { lineErrorText } from "@/lib/line";
import { commentPayload } from "@/lib/validation";
import { PUT as putDates } from "@/app/api/tasks/dates/route";
import { POST as leavePlan } from "@/app/api/plans/[id]/leave/route";

const put = (body: unknown) => new NextRequest("http://localhost/api/tasks/dates", { method: "PUT", body: JSON.stringify(body) });
const task = {
  id: "t1",
  project_id: "p1",
  task_name: "Wiring",
  start_date: "2026-12-01",
  due_date: "2026-12-10",
  update_date: null,
  status: "In Progress",
  percent_complete: "40",
};

beforeEach(() => {
  vi.clearAllMocks();
  h.db.$transaction.mockImplementation(async (fn: (tx: typeof h.db) => unknown) => fn(h.db));
  h.db.task.findUnique.mockResolvedValue(task);
  h.db.project.findFirst.mockResolvedValue({ id: "p1", project_code: "26M001" });
  h.canManage.mockResolvedValue(true);
});

describe("lineErrorText (Thai replies on LINE)", () => {
  it("never shows the technical English message", () => {
    expect(lineErrorText({ status: 403, message: "Forbidden: You do not have permission to edit this task's status." })).toContain("ไม่มีสิทธิ์");
    expect(lineErrorText({ status: 404, message: "Task not found" })).toContain("ไม่พบ");
    expect(lineErrorText({ status: 400, message: "A parent task's status comes from its subtasks. Change the subtasks instead." })).toContain("งานย่อย");
    expect(lineErrorText({ status: 400, message: "This project does not accept issues." })).toContain("ปิดรับ");
    expect(lineErrorText({ status: 500, message: "boom" })).toContain("ลองใหม่");
  });

  it("passes through messages that are already Thai", () => {
    expect(lineErrorText({ status: 403, message: "ผู้แจ้งยกเลิกได้เท่านั้น" })).toBe("ผู้แจ้งยกเลิกได้เท่านั้น");
  });
});

describe("PUT /api/tasks/dates (Gantt drag)", () => {
  it("an assignee cannot drag the dates (same rule as the edit form)", async () => {
    h.canManage.mockResolvedValue(false);
    const res = await putDates(put({ task_id: "t1", start_date: "2026-12-03", due_date: "2026-12-12" }));
    expect(res.status).toBe(403);
    expect(h.db.task.update).not.toHaveBeenCalled();
  });

  it("an assignee can still drag the progress bar; 100% becomes Done and is logged", async () => {
    h.canManage.mockResolvedValue(false);
    const res = await putDates(put({ task_id: "t1", percent_complete: 100 }));
    expect(res.status).toBe(200);
    const data = (h.db.task.update.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data;
    expect(data).toMatchObject({ percent_complete: "100", status: "Done" });
    expect(h.recompute).toHaveBeenCalledWith("p1");
    expect(h.audit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: "UPDATE TASK DATES", entity_id: "t1", details: expect.objectContaining({ status: { from: "In Progress", to: "Done" } }) })
    );
  });

  it("dragging a parent's progress is refused (it comes from sub-tasks)", async () => {
    h.db.task.count.mockResolvedValue(2);
    const res = await putDates(put({ task_id: "t1", percent_complete: 70 }));
    expect(res.status).toBe(400);
  });

  it("a manager moving dates is allowed and logged with before → after", async () => {
    const res = await putDates(put({ task_id: "t1", start_date: "2026-12-03", due_date: "2026-12-12" }));
    expect(res.status).toBe(200);
    expect(h.audit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ details: expect.objectContaining({ due_date: { from: "2026-12-10", to: "2026-12-12" } }) })
    );
  });
});

describe("plan actions are logged", () => {
  it("leaving a plan writes a LEAVE PLAN entry", async () => {
    h.db.plan.findUnique.mockResolvedValue({ id: "pl1", user_id: "u-owner", companions: "u-me, u-a", project_id: "p1", start_date: "2026-12-10", location: "Site A" });
    await leavePlan(new NextRequest("http://localhost/x", { method: "POST" }), { params: Promise.resolve({ id: "pl1" }) });
    expect(h.audit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: "LEAVE PLAN", entity_type: "plan", entity_id: "pl1" })
    );
  });
});

describe("commentPayload", () => {
  it("validates content and cleans mentions", () => {
    expect(commentPayload.safeParse({ content: "  " }).success).toBe(false);
    expect(commentPayload.safeParse({ content: "x".repeat(5001) }).success).toBe(false);
    const r = commentPayload.parse({ content: " hi ", mentions: ["a", "a", " b ", ""] });
    expect(r).toEqual({ content: "hi", mentions: ["a", "b"] });
    expect(commentPayload.parse({ content: "hi", mentions: "not-an-array" }).mentions).toBeUndefined();
  });
});
