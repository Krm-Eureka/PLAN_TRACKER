import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Baseline (เฟส 5): service + route ด้วย DB จำลอง
 * ตรวจ: 401/403/404/409/422, เหตุผลตอน re-baseline, ทุกอย่างใน transaction เดียว (ล้ม = ไม่ audit), audit before/after
 */
const T0 = new Date("2026-12-01T03:00:00.000Z");
const h = vi.hoisted(() => {
  const db = {
    project: { findFirst: vi.fn(), updateMany: vi.fn(async (_a: unknown) => ({ count: 1 })) },
    task: { count: vi.fn(async (_a: unknown) => 4) },
    projectBaseline: { create: vi.fn(async (_a: { data: Record<string, unknown> }) => ({})), findMany: vi.fn(async (_a: unknown) => [] as unknown[]) },
    $executeRaw: vi.fn(async (..._a: unknown[]) => 5),
    $transaction: vi.fn(),
  };
  return {
    db,
    ctx: { current: null as null | Record<string, unknown> },
    audit: vi.fn(async (_actor: unknown, _e: Record<string, unknown>) => {}),
    canEdit: vi.fn(async (..._a: unknown[]) => true),
    canView: vi.fn(async (..._a: unknown[]) => true),
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: h.db }));
vi.mock("@/app/api/auth/[...nextauth]/route", () => ({ authOptions: {} }));
vi.mock("@/lib/logger", () => ({ audit: h.audit, logActivity: vi.fn(async () => {}) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/permissions", async (orig) => {
  const real = await orig<typeof import("@/lib/permissions")>();
  return { ...real, getSessionContext: vi.fn(async () => h.ctx.current), canEditProject: h.canEdit, canViewProject: h.canView };
});

import { NextRequest } from "next/server";
import { GET, POST } from "@/app/api/projects/[id]/baseline/route";

const member = { id: "u1", token: "", email: "m@co.th", department: "IT", role_system: "Engineer", isAdmin: false };
const project = (over: Record<string, unknown> = {}) => ({
  id: "p1",
  project_code: "26M001",
  project_name: "Line A",
  start_date: "2026-12-01",
  end_date: "2027-01-31",
  baseline_version: 0,
  baseline_start_date: null,
  baseline_end_date: null,
  baseline_set_at: null,
  baseline_set_by: null,
  ...over,
});
const req = (method: string, data?: unknown) =>
  new NextRequest("http://localhost/api/projects/p1/baseline", { method, body: data === undefined ? undefined : JSON.stringify(data), headers: { "content-type": "application/json" } });
const idCtx = { params: Promise.resolve({ id: "p1" }) };

beforeEach(() => {
  vi.clearAllMocks();
  h.ctx.current = member;
  h.canEdit.mockResolvedValue(true);
  h.canView.mockResolvedValue(true);
  h.db.project.findFirst.mockResolvedValue(project());
  h.db.project.updateMany.mockResolvedValue({ count: 1 });
  h.db.$transaction.mockImplementation(async (fn: (tx: typeof h.db) => unknown) => fn(h.db));
});

describe("access", () => {
  it("401 without a session, 403 for pending accounts", async () => {
    h.ctx.current = null;
    expect((await POST(req("POST", {}), idCtx)).status).toBe(401);
    expect((await GET(req("GET"), idCtx)).status).toBe(401);
    h.ctx.current = { ...member, role_system: "pending" };
    expect((await POST(req("POST", {}), idCtx)).status).toBe(403);
  });

  it("404 for an unknown project, 403 when the user cannot edit / view it", async () => {
    h.db.project.findFirst.mockResolvedValueOnce(null);
    expect((await POST(req("POST", {}), idCtx)).status).toBe(404);
    h.canEdit.mockResolvedValueOnce(false);
    expect((await POST(req("POST", {}), idCtx)).status).toBe(403);
    h.canView.mockResolvedValueOnce(false);
    expect((await GET(req("GET"), idCtx)).status).toBe(403);
    expect(h.db.$transaction).not.toHaveBeenCalled();
  });
});

describe("save baseline", () => {
  it("first baseline needs no reason; copies dates in one transaction and audits SET BASELINE", async () => {
    const res = await POST(req("POST", {}), idCtx);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ version: 1, task_count: 4 });

    expect(h.db.$transaction).toHaveBeenCalledTimes(1);
    expect(h.db.project.updateMany).toHaveBeenCalledWith({
      where: { id: "p1", baseline_version: 0 },
      data: expect.objectContaining({ baseline_version: 1, baseline_start_date: "2026-12-01", baseline_end_date: "2027-01-31", baseline_set_by: "u1" }),
    });
    expect(h.db.$executeRaw).toHaveBeenCalledTimes(1);
    const created = h.db.projectBaseline.create.mock.calls[0][0].data;
    expect(created).toMatchObject({ project_id: "p1", version: 1, task_count: 4, reason: null, set_by: "u1" });
    expect(String(created.id)).toMatch(/^[0-9a-f-]{36}$/);

    const entry = h.audit.mock.calls[0][1];
    expect(entry).toMatchObject({ action: "SET BASELINE", entity_type: "project", entity_id: "p1", reason: null });
    expect(entry.details).toMatchObject({ before: { baseline_version: 0 }, after: { baseline_version: 1, baseline_end_date: "2027-01-31" } });
  });

  it("re-baseline requires a reason (422) and then stores it as the next version", async () => {
    h.db.project.findFirst.mockResolvedValue(project({ baseline_version: 2, baseline_end_date: "2027-01-15" }));
    for (const body of [{}, { reason: "  abc  " }]) {
      const r = await POST(req("POST", body), idCtx);
      expect(r.status).toBe(422);
      expect((await r.json()).message).toContain("reason");
    }
    expect(h.db.$transaction).not.toHaveBeenCalled();

    const ok = await POST(req("POST", { reason: "Customer moved the FAT date" }), idCtx);
    expect(await ok.json()).toMatchObject({ version: 3 });
    expect(h.db.projectBaseline.create.mock.calls[0][0].data).toMatchObject({ version: 3, reason: "Customer moved the FAT date" });
    expect(h.audit.mock.calls[0][1]).toMatchObject({ action: "REBASELINE", reason: "Customer moved the FAT date" });
  });

  it("rejects a reason over the limit before touching the database", async () => {
    expect((await POST(req("POST", { reason: "x".repeat(501) }), idCtx)).status).toBe(400);
    expect(h.db.project.findFirst).not.toHaveBeenCalled();
  });

  it("stores unreadable project dates as null", async () => {
    h.db.project.findFirst.mockResolvedValue(project({ start_date: "", end_date: "not a date" }));
    await POST(req("POST", {}), idCtx);
    expect(h.db.project.updateMany.mock.calls[0][0]).toMatchObject({ data: { baseline_start_date: null, baseline_end_date: null } });
  });

  it("409 when someone else saved a baseline at the same time; nothing audited", async () => {
    h.db.project.updateMany.mockResolvedValueOnce({ count: 0 });
    expect((await POST(req("POST", {}), idCtx)).status).toBe(409);
    expect(h.db.projectBaseline.create).not.toHaveBeenCalled();

    h.db.projectBaseline.create.mockRejectedValueOnce(Object.assign(new Error("unique"), { code: "P2002" }));
    expect((await POST(req("POST", {}), idCtx)).status).toBe(409);
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("a failure inside the transaction surfaces as 500 and is not audited", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    h.db.$executeRaw.mockRejectedValueOnce(new Error("boom"));
    expect((await POST(req("POST", {}), idCtx)).status).toBe(500);
    expect(h.audit).not.toHaveBeenCalled();
  });
});

describe("history", () => {
  it("returns the current baseline and versions newest first", async () => {
    h.db.project.findFirst.mockResolvedValue(project({ baseline_version: 2, baseline_start_date: "2026-12-01", baseline_end_date: "2027-02-01", baseline_set_at: T0 }));
    h.db.projectBaseline.findMany.mockResolvedValue([
      { version: 2, start_date: "2026-12-01", end_date: "2027-02-01", task_count: 4, reason: "Scope added", created_at: T0, setter: { name_en: "Pat", name_th: "", nickname: null } },
      { version: 1, start_date: "2026-12-01", end_date: "2027-01-31", task_count: 3, reason: null, created_at: T0, setter: null },
    ]);
    const body = await (await GET(req("GET"), idCtx)).json();
    expect(body.baseline).toMatchObject({ version: 2, end_date: "2027-02-01", set_at: T0.toISOString() });
    expect(body.baseline.history.map((v: { version: number; set_by_name: string }) => [v.version, v.set_by_name])).toEqual([
      [2, "Pat"],
      [1, ""],
    ]);
    expect(h.db.projectBaseline.findMany.mock.calls[0][0]).toMatchObject({ where: { project_id: "p1" }, orderBy: { version: "desc" } });
  });
});
