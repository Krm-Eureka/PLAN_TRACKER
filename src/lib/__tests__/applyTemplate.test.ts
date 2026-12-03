import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Project Templates (เฟส 4b): เพิ่มงานจากเทมเพลตให้โปรเจกต์ที่มีอยู่
 * ตรวจ: 401/403/404/422, สิทธิ์แก้โปรเจกต์, วันตั้งต้น, สร้างใน transaction, อัปเดต % โปรเจกต์, audit
 */
const h = vi.hoisted(() => {
  const db = {
    project: { findFirst: vi.fn(async (_args: unknown) => null as unknown) },
    projectTemplate: { findUnique: vi.fn(async (_args: unknown) => null as unknown) },
    task: {
      findMany: vi.fn(async (_args: unknown) => [] as unknown[]),
      createMany: vi.fn(async (_args: { data: Record<string, unknown>[] }) => ({ count: 0 })),
    },
    role: { findMany: vi.fn(async () => [] as unknown[]) },
    $transaction: vi.fn(),
  };
  return {
    db,
    ctx: { current: null as null | Record<string, unknown> },
    canEdit: vi.fn(async (_ctx: unknown, _p: unknown) => true),
    audit: vi.fn(async (_ctx: unknown, _e: Record<string, unknown>) => {}),
    updater: vi.fn(async (_id: string) => {}),
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: h.db }));
vi.mock("@/app/api/auth/[...nextauth]/route", () => ({ authOptions: {} }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/logger", () => ({ audit: h.audit, logActivity: vi.fn(async () => {}) }));
vi.mock("@/lib/taskUpdater", () => ({ updateProjectAndParentTasks: h.updater }));
vi.mock("@/lib/permissions", async (orig) => {
  const real = await orig<typeof import("@/lib/permissions")>();
  return { ...real, getSessionContext: vi.fn(async () => h.ctx.current), canEditProject: h.canEdit };
});

import { NextRequest } from "next/server";
import { POST } from "@/app/api/projects/[id]/apply-template/route";

const member = { id: "u1", token: "", email: "m@co.th", department: "IT", role_system: "Engineer", isAdmin: false };
const project = { id: "p1", project_code: "26M001", project_name: "Line", start_date: "2026-12-01" };
const template = (over: Record<string, unknown> = {}) => ({
  id: "t1",
  name: "Machine M",
  description: null,
  project_type: "M",
  is_active: true,
  updated_at: new Date("2026-12-01T00:00:00Z"),
  creator: null,
  _count: { tasks: 2 },
  tasks: [
    { id: "x1", parent_id: null, task_name: "Design", description: null, priority: null, task_type: null, phase_tags: [], start_offset_days: 0, duration_days: 5 },
    { id: "x2", parent_id: "x1", task_name: "Review", description: null, priority: "High", task_type: null, phase_tags: [], start_offset_days: 4, duration_days: 1 },
  ],
  ...over,
});
const call = (data: unknown, id = "p1") =>
  POST(new NextRequest(`http://localhost/api/projects/${id}/apply-template`, { method: "POST", body: JSON.stringify(data), headers: { "content-type": "application/json" } }), {
    params: Promise.resolve({ id }),
  });
const created = () => h.db.task.createMany.mock.calls[0][0].data;

beforeEach(() => {
  vi.clearAllMocks();
  h.ctx.current = member;
  h.canEdit.mockResolvedValue(true);
  h.db.project.findFirst.mockResolvedValue(project);
  h.db.projectTemplate.findUnique.mockResolvedValue(template());
  h.db.task.findMany.mockResolvedValue([{ parent_task_id: null, task_order: "2" }]);
  h.db.$transaction.mockImplementation(async (fn: (tx: typeof h.db) => unknown) => fn(h.db));
});

describe("POST /api/projects/:id/apply-template", () => {
  it("adds the template's tasks after existing ones, from the project start", async () => {
    const res = await call({ template_id: "t1" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ created: 2, anchor: "2026-12-01" });
    expect(h.db.$transaction).toHaveBeenCalledTimes(1);
    const rows = created();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ project_id: "p1", task_name: "Design", status: "To Do", task_order: "3", start_date: "2026-12-01", due_date: "2026-12-05", priority: "Medium" });
    expect(rows[1]).toMatchObject({ task_order: "3.1", parent_task_id: rows[0].id, start_date: "2026-12-05", priority: "High" });
    expect(h.updater).toHaveBeenCalledWith("p1");
    expect(h.audit).toHaveBeenCalledWith(
      member,
      expect.objectContaining({ action: "APPLY TEMPLATE", entity_type: "project", entity_id: "p1", details: expect.objectContaining({ meta: expect.objectContaining({ tasks_added: 2, template_id: "t1" }) }) })
    );
  });

  it("uses the chosen start date when given", async () => {
    await call({ template_id: "t1", anchor_date: "2027-01-10" });
    expect(created()[0]).toMatchObject({ start_date: "2027-01-10", due_date: "2027-01-14" });
  });

  it("401 without a session, 400 for a bad body", async () => {
    h.ctx.current = null;
    expect((await call({ template_id: "t1" })).status).toBe(401);
    h.ctx.current = member;
    expect((await call({ template_id: "t1", anchor_date: "01/12/2026" })).status).toBe(400);
  });

  it("403 when the user cannot edit the project; 404 for a missing project or template", async () => {
    h.canEdit.mockResolvedValueOnce(false);
    expect((await call({ template_id: "t1" })).status).toBe(403);
    h.db.project.findFirst.mockResolvedValueOnce(null);
    expect((await call({ template_id: "t1" }, "nope")).status).toBe(404);
    h.db.projectTemplate.findUnique.mockResolvedValueOnce(null);
    expect((await call({ template_id: "nope" })).status).toBe(404);
    expect(h.db.task.createMany).not.toHaveBeenCalled();
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("422 without any start date, and for an empty or turned-off template", async () => {
    h.db.project.findFirst.mockResolvedValueOnce({ ...project, start_date: "" });
    expect((await call({ template_id: "t1" })).status).toBe(422);
    h.db.projectTemplate.findUnique.mockResolvedValueOnce(template({ tasks: [], _count: { tasks: 0 } }));
    expect((await call({ template_id: "t1" })).status).toBe(422);
    h.db.projectTemplate.findUnique.mockResolvedValueOnce(template({ is_active: false }));
    expect((await call({ template_id: "t1" })).status).toBe(404);
    expect(h.db.task.createMany).not.toHaveBeenCalled();
  });

  it("a failed write leaves no audit and no project update", async () => {
    h.db.task.createMany.mockRejectedValueOnce(new Error("db down"));
    expect((await call({ template_id: "t1" })).status).toBe(500);
    expect(h.updater).not.toHaveBeenCalled();
    expect(h.audit).not.toHaveBeenCalled();
  });
});
