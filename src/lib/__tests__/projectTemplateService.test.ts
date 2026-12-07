import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Project Templates (เฟส 4a): service + route ด้วย DB จำลอง
 * ตรวจ: 401/403/404/409/422, สิทธิ์ตามสวิตช์ role, เทมเพลตที่ปิด, บันทึกงานทั้งชุดใน transaction, audit
 */
const T0 = new Date("2026-12-01T00:00:00.000Z");
const h = vi.hoisted(() => {
  const db = {
    projectTemplate: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(async (_args: { where: Record<string, unknown> }) => null as unknown),
      findUniqueOrThrow: vi.fn(),
      create: vi.fn(async (_args: { data: Record<string, unknown> }) => ({})),
      update: vi.fn(async (_args: unknown) => ({})),
      delete: vi.fn(async (_args: unknown) => ({})),
    },
    projectTemplateTask: {
      createMany: vi.fn(async (_args: { data: unknown[] }) => ({ count: 0 })),
      deleteMany: vi.fn(async (_args: unknown) => ({ count: 0 })),
    },
    role: { findMany: vi.fn(async () => [] as unknown[]) },
    // ค่าที่แอดมินแก้ใน Settings › Limits (ว่าง = ค่าเริ่มต้น)
    appLimit: { findMany: vi.fn(async () => [] as unknown[]) },
    $transaction: vi.fn(),
  };
  return { db, ctx: { current: null as null | Record<string, unknown> }, audit: vi.fn(async () => {}) };
});

vi.mock("@/lib/prisma", () => ({ prisma: h.db }));
vi.mock("@/app/api/auth/[...nextauth]/route", () => ({ authOptions: {} }));
vi.mock("@/lib/logger", () => ({ audit: h.audit, logActivity: vi.fn(async () => {}) }));
vi.mock("@/lib/permissions", async (orig) => {
  const real = await orig<typeof import("@/lib/permissions")>();
  return { ...real, getSessionContext: vi.fn(async () => h.ctx.current) };
});

import { NextRequest } from "next/server";
import { invalidateProjectAccessCache } from "@/lib/permissions";
import { invalidateLimitCache } from "@/lib/limitService";
import { GET as listRoute, POST as createRoute } from "@/app/api/project-templates/route";
import { DELETE as deleteRoute, GET as getRoute, PUT as putRoute } from "@/app/api/project-templates/[id]/route";

const member = { id: "u1", token: "", email: "m@co.th", department: "IT", role_system: "Engineer", isAdmin: false };
const admin = { ...member, id: "u-admin", role_system: "Admin", isAdmin: true };
const summary = (over: Record<string, unknown> = {}) => ({
  id: "t1",
  name: "Machine M",
  description: null,
  project_type: "M",
  is_active: true,
  updated_at: T0,
  creator: { name_en: "Creator", name_th: "", nickname: null },
  _count: { tasks: 2 },
  ...over,
});
const task = (key: string, parent_key: string | null = null) => ({ key, parent_key, task_name: `Task ${key}`, start_offset_days: 0, duration_days: 1 });
const body = (over: Record<string, unknown> = {}) => ({ name: "Machine M", project_type: "m", tasks: [task("a"), task("a1", "a"), task("b")], ...over });

const req = (url: string, method = "GET", data?: unknown) =>
  new NextRequest(`http://localhost${url}`, { method, body: data === undefined ? undefined : JSON.stringify(data), headers: { "content-type": "application/json" } });
const idCtx = (id = "t1") => ({ params: Promise.resolve({ id }) });
const setRole = (can_manage_templates: boolean) => {
  h.db.role.findMany.mockResolvedValue([{ role_name: "Engineer", can_manage_templates }]);
  invalidateProjectAccessCache();
};

beforeEach(() => {
  vi.clearAllMocks();
  invalidateLimitCache();
  h.db.appLimit.findMany.mockResolvedValue([]);
  h.ctx.current = member;
  setRole(false);
  h.db.projectTemplate.findFirst.mockResolvedValue(null);
  h.db.projectTemplate.findUniqueOrThrow.mockResolvedValue(summary({ _count: { tasks: 3 } }));
  h.db.$transaction.mockImplementation(async (fn: (tx: typeof h.db) => unknown) => fn(h.db));
});

describe("auth and permission switch", () => {
  it("401 without a session, 403 for pending accounts", async () => {
    h.ctx.current = null;
    expect((await listRoute(req("/api/project-templates"))).status).toBe(401);
    expect((await createRoute(req("/api/project-templates", "POST", body()))).status).toBe(401);
    expect((await putRoute(req("/api/project-templates/t1", "PUT", body()), idCtx())).status).toBe(401);
    expect((await deleteRoute(req("/api/project-templates/t1", "DELETE"), idCtx())).status).toBe(401);
    h.ctx.current = { ...member, role_system: "pending" };
    expect((await listRoute(req("/api/project-templates"))).status).toBe(403);
  });

  it("roles without the switch can list but not change templates", async () => {
    h.db.projectTemplate.findMany.mockResolvedValue([summary()]);
    const list = await (await listRoute(req("/api/project-templates?include_inactive=1"))).json();
    expect(list).toMatchObject({ can_manage: false, templates: [{ id: "t1", task_count: 2, creator_name: "Creator" }] });
    // ขอดูเทมเพลตที่ปิดไว้ แต่ไม่มีสิทธิ์ → เห็นเฉพาะที่เปิด
    expect(h.db.projectTemplate.findMany.mock.calls[0][0].where).toEqual({ is_active: true });
    expect((await createRoute(req("/api/project-templates", "POST", body()))).status).toBe(403);
    expect((await putRoute(req("/api/project-templates/t1", "PUT", body()), idCtx())).status).toBe(403);
    expect((await deleteRoute(req("/api/project-templates/t1", "DELETE"), idCtx())).status).toBe(403);
    expect(h.db.projectTemplate.create).not.toHaveBeenCalled();
  });

  it("the role switch and admins grant management", async () => {
    setRole(true);
    expect((await createRoute(req("/api/project-templates", "POST", body()))).status).toBe(201);
    h.ctx.current = admin;
    setRole(false);
    expect((await createRoute(req("/api/project-templates", "POST", body({ name: "Other" })))).status).toBe(201);
  });
});

describe("create / update", () => {
  beforeEach(() => setRole(true));

  it("creates the template and all tasks in one transaction, parents linked to new ids", async () => {
    const res = await createRoute(req("/api/project-templates", "POST", body()));
    expect(res.status).toBe(201);
    expect(h.db.$transaction).toHaveBeenCalledTimes(1);
    expect(h.db.projectTemplate.create.mock.calls[0][0].data).toMatchObject({ name: "Machine M", name_key: "machine m", project_type: "M", created_by: "u1" });
    const rows = h.db.projectTemplateTask.createMany.mock.calls[0][0].data as { id: string; parent_id: string | null; sort_order: number }[];
    expect(rows.map((r) => r.sort_order)).toEqual([0, 1, 2]);
    expect(rows[1].parent_id).toBe(rows[0].id);
    expect(rows[0].id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    expect(h.audit).toHaveBeenCalledWith(member, expect.objectContaining({ action: "CREATE TEMPLATE", entity_type: "template" }));
  });

  it("422 with a clear message for bad structure or over the admin-set task limit; 400 over the system maximum", async () => {
    const bad = await createRoute(req("/api/project-templates", "POST", body({ tasks: [task("a1", "a"), task("a")] })));
    expect(bad.status).toBe(422);
    expect((await bad.json()).message).toMatch(/after its main task/);
    // ค่าเริ่มต้น 400
    const many = Array.from({ length: 401 }, (_, i) => task(`k${i}`));
    const over = await createRoute(req("/api/project-templates", "POST", body({ tasks: many })));
    expect(over.status).toBe(422);
    expect((await over.json()).message).toContain("up to 400 tasks");
    // เพดานระบบ (Zod) 1000
    const huge = Array.from({ length: 1001 }, (_, i) => task(`k${i}`));
    expect((await createRoute(req("/api/project-templates", "POST", body({ tasks: huge })))).status).toBe(400);
    expect(h.db.projectTemplate.create).not.toHaveBeenCalled();
  });

  it("uses the task limit an admin set (list shows it; saving over it is refused)", async () => {
    setRole(true);
    h.db.appLimit.findMany.mockResolvedValue([{ key: "quota.template_tasks", value: 10, window_sec: null }]);
    h.db.projectTemplate.findMany.mockResolvedValueOnce([]);
    const list = await (await listRoute(req("/api/project-templates"))).json();
    expect(list.task_limit).toBe(10);
    const eleven = Array.from({ length: 11 }, (_, i) => task(`k${i}`));
    const r = await createRoute(req("/api/project-templates", "POST", body({ tasks: eleven })));
    expect(r.status).toBe(422);
    expect((await r.json()).message).toContain("up to 10 tasks");
    const ten = Array.from({ length: 10 }, (_, i) => task(`k${i}`));
    expect((await createRoute(req("/api/project-templates", "POST", body({ tasks: ten })))).status).toBe(201);
  });

  it("409 for a duplicate name (any case), including the DB unique index", async () => {
    h.db.projectTemplate.findFirst.mockResolvedValueOnce({ id: "other" });
    expect((await createRoute(req("/api/project-templates", "POST", body({ name: "MACHINE m" })))).status).toBe(409);
    h.db.projectTemplate.create.mockRejectedValueOnce(Object.assign(new Error("dup"), { code: "P2002", meta: { target: ["name_key"] } }));
    expect((await createRoute(req("/api/project-templates", "POST", body()))).status).toBe(409);
  });

  it("update replaces the task list and audits what changed", async () => {
    h.db.projectTemplate.findUnique.mockResolvedValue(summary());
    const res = await putRoute(req("/api/project-templates/t1", "PUT", body({ name: "Machine M v2", is_active: false })), idCtx());
    expect(res.status).toBe(200);
    expect(h.db.projectTemplateTask.deleteMany).toHaveBeenCalledWith({ where: { template_id: "t1" } });
    expect(h.db.projectTemplateTask.createMany).toHaveBeenCalled();
    expect(h.audit).toHaveBeenCalledWith(
      member,
      expect.objectContaining({ action: "UPDATE TEMPLATE", details: expect.objectContaining({ changed_fields: ["name", "is_active", "task_count"] }) })
    );
    expect(h.db.projectTemplate.findFirst.mock.calls[0][0].where).toMatchObject({ id: { not: "t1" } });
  });

  it("404 for a missing template; a failed save leaves nothing half-written", async () => {
    h.db.projectTemplate.findUnique.mockResolvedValue(null);
    expect((await putRoute(req("/api/project-templates/nope", "PUT", body()), idCtx("nope"))).status).toBe(404);
    expect((await deleteRoute(req("/api/project-templates/nope", "DELETE"), idCtx("nope"))).status).toBe(404);
    h.db.projectTemplate.findUnique.mockResolvedValue(summary());
    h.db.projectTemplateTask.createMany.mockRejectedValueOnce(new Error("db down"));
    expect((await putRoute(req("/api/project-templates/t1", "PUT", body()), idCtx())).status).toBe(500);
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("delete is audited", async () => {
    h.db.projectTemplate.findUnique.mockResolvedValue(summary());
    expect((await deleteRoute(req("/api/project-templates/t1", "DELETE"), idCtx())).status).toBe(200);
    expect(h.audit).toHaveBeenCalledWith(member, expect.objectContaining({ action: "DELETE TEMPLATE" }));
  });
});

describe("get one", () => {
  const withTasks = (over: Record<string, unknown> = {}) =>
    summary({
      tasks: [
        { id: "x1", parent_id: null, task_name: "A", description: null, priority: null, task_type: null, phase_tags: ["KC"], start_offset_days: 0, duration_days: 2 },
        { id: "x2", parent_id: "x1", task_name: "A1", description: null, priority: "High", task_type: "dev", phase_tags: [], start_offset_days: 1, duration_days: 1 },
      ],
      ...over,
    });
  it("returns tasks with parent keys", async () => {
    h.db.projectTemplate.findUnique.mockResolvedValue(withTasks());
    const { template } = await (await getRoute(req("/api/project-templates/t1"), idCtx())).json();
    expect(template.tasks[1]).toMatchObject({ key: "x2", parent_key: "x1", priority: "High" });
  });
  it("hides turned-off templates from people who cannot manage them", async () => {
    h.db.projectTemplate.findUnique.mockResolvedValue(withTasks({ is_active: false }));
    expect((await getRoute(req("/api/project-templates/t1"), idCtx())).status).toBe(404);
    setRole(true);
    expect((await getRoute(req("/api/project-templates/t1"), idCtx())).status).toBe(200);
  });
});
