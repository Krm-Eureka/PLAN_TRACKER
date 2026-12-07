import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * เฟส 6: service + route ของ dependency ด้วย DB จำลอง
 * ตรวจ: 401/403/404/400/409/422, สิทธิ์ PM/หัวหน้า (ผู้รับงานไม่ได้), IDOR, lock + transaction, audit ครั้งเดียว, ไม่แตะ baseline
 */
const T0 = new Date("2026-12-01T00:00:00.000Z");
const h = vi.hoisted(() => {
  const db = {
    task: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn(async (a: unknown) => a) },
    project: { findUnique: vi.fn(), findFirst: vi.fn() },
    taskDependency: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(async (a: { data: Record<string, unknown> }) => ({ ...a.data, updated_at: new Date("2026-12-01T00:00:00.000Z") })),
      update: vi.fn(async (a: { where: { id: string }; data: Record<string, unknown> }) => ({
        id: a.where.id,
        predecessor_id: "a",
        successor_id: "b",
        ...a.data,
        updated_at: new Date("2026-12-02T00:00:00.000Z"),
      })),
      delete: vi.fn(async () => ({})),
    },
    $executeRaw: vi.fn(async () => 1),
    $transaction: vi.fn(),
  };
  return {
    db,
    ctx: { current: null as null | Record<string, unknown> },
    canManage: vi.fn(async (..._a: unknown[]) => true),
    canView: vi.fn(async () => true),
    audit: vi.fn(async () => {}),
    recompute: vi.fn(async () => {}),
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: h.db }));
vi.mock("@/app/api/auth/[...nextauth]/route", () => ({ authOptions: {} }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/lib/logger", () => ({ audit: h.audit, logActivity: vi.fn(async () => {}) }));
vi.mock("@/lib/taskUpdater", () => ({ updateProjectAndParentTasks: h.recompute }));
vi.mock("@/lib/permissions", async (orig) => {
  const real = await orig<typeof import("@/lib/permissions")>();
  return {
    ...real,
    getSessionContext: vi.fn(async () => h.ctx.current),
    canManageTask: h.canManage,
    canViewProject: h.canView,
  };
});

import { NextRequest } from "next/server";
import { GET as listRoute } from "@/app/api/projects/[id]/dependencies/route";
import { POST as createRoute } from "@/app/api/tasks/dependencies/route";
import { DELETE as deleteRoute, PATCH as patchRoute } from "@/app/api/tasks/dependencies/[id]/route";
import { POST as previewRoute } from "@/app/api/tasks/dependencies/preview/route";
import { POST as cascadeRoute } from "@/app/api/tasks/dependencies/cascade/route";
import { dependencyFlags } from "@/lib/taskDependencyService";

const pm = { id: "u-pm", token: "", email: "pm@co.th", department: "IT", role_system: "manager", isAdmin: false };
const t = (id: string, start: string | null, due: string | null, over: Record<string, unknown> = {}) => ({
  id,
  project_id: "p1",
  task_name: id.toUpperCase(),
  start_date: start,
  due_date: due,
  parent_task_id: null,
  status: "To Do",
  assignee_id: null,
  ...over,
});
const d = (id: string, p: string, s: string, over: Record<string, unknown> = {}) => ({
  id,
  project_id: "p1",
  predecessor_id: p,
  successor_id: s,
  type: "FS",
  lag_days: 0,
  created_at: T0,
  updated_at: T0,
  ...over,
});
let tasks = [t("a", "2027-01-01", "2027-01-05"), t("b", "2027-01-06", "2027-01-08"), t("c", "2027-01-09", "2027-01-09", { status: "Done" }), t("x", "2027-01-01", "2027-01-01", { project_id: "p2" })];
let deps = [d("d1", "a", "b")];

const json = (url: string, method: string, body?: unknown) =>
  new NextRequest(`http://localhost${url}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  h.ctx.current = pm;
  h.canManage.mockResolvedValue(true);
  h.canView.mockResolvedValue(true);
  tasks = [t("a", "2027-01-01", "2027-01-05"), t("b", "2027-01-06", "2027-01-08"), t("c", "2027-01-09", "2027-01-09", { status: "Done" }), t("x", "2027-01-01", "2027-01-01", { project_id: "p2" })];
  deps = [d("d1", "a", "b")];
  h.db.$transaction.mockImplementation(async (fn: (tx: typeof h.db) => unknown) => fn(h.db));
  h.db.task.findUnique.mockImplementation(async (a: { where: { id: string } }) => tasks.find((x) => x.id === a.where.id) ?? null);
  h.db.task.findMany.mockImplementation(async (a: { where: { project_id: string } }) => tasks.filter((x) => x.project_id === a.where.project_id));
  h.db.taskDependency.findMany.mockImplementation(async () => deps);
  h.db.taskDependency.findUnique.mockImplementation(async (a: { where: { id: string } }) => deps.find((x) => x.id === a.where.id) ?? null);
  h.db.project.findUnique.mockImplementation(async (a: { where: { id: string } }) => ({ id: a.where.id, project_code: a.where.id.toUpperCase(), managers: [], departments: [] }));
  h.db.project.findFirst.mockResolvedValue({ id: "p1" });
});

describe("GET /api/projects/:id/dependencies", () => {
  it("401 / 403 / 404", async () => {
    h.ctx.current = null;
    expect((await listRoute(json("/x", "GET"), params("p1"))).status).toBe(401);
    h.ctx.current = { ...pm, role_system: "pending" };
    expect((await listRoute(json("/x", "GET"), params("p1"))).status).toBe(403);
    h.ctx.current = pm;
    h.canView.mockResolvedValue(false);
    expect((await listRoute(json("/x", "GET"), params("p1"))).status).toBe(403);
    h.db.project.findFirst.mockResolvedValue(null);
    expect((await listRoute(json("/x", "GET"), params("nope"))).status).toBe(404);
  });

  it("returns links and conflicts", async () => {
    tasks[1] = t("b", "2027-01-03", "2027-01-08");
    const res = await listRoute(json("/x", "GET"), params("p1"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.dependencies).toEqual([expect.objectContaining({ id: "d1", type: "FS", lag_days: 0 })]);
    expect(body.conflicts).toEqual([{ dependency_id: "d1", successor_id: "b", earliest_start: "2027-01-06", actual_start: "2027-01-03" }]);
  });
});

describe("POST /api/tasks/dependencies", () => {
  const body = { predecessor_id: "b", successor_id: "c", type: "SS", lag_days: 2 };

  it("400 for bad payloads", async () => {
    expect((await createRoute(json("/x", "POST", { ...body, type: "FF" }))).status).toBe(400);
    expect((await createRoute(json("/x", "POST", { ...body, lag_days: 400 }))).status).toBe(400);
    expect((await createRoute(json("/x", "POST", { ...body, lag_days: 1.5 }))).status).toBe(400);
    expect(h.db.taskDependency.create).not.toHaveBeenCalled();
  });

  it("403 when the user only works on the task (not PM/lead)", async () => {
    h.canManage.mockResolvedValue(false);
    expect((await createRoute(json("/x", "POST", body))).status).toBe(403);
    expect(h.db.taskDependency.create).not.toHaveBeenCalled();
  });

  it("404 for an unknown task; 422 across projects, for a cycle or a duplicate", async () => {
    expect((await createRoute(json("/x", "POST", { ...body, predecessor_id: "zz" }))).status).toBe(404);
    expect((await createRoute(json("/x", "POST", { ...body, predecessor_id: "x" }))).status).toBe(422);
    expect((await createRoute(json("/x", "POST", { predecessor_id: "b", successor_id: "a" }))).status).toBe(422);
    expect((await createRoute(json("/x", "POST", { predecessor_id: "a", successor_id: "b" }))).status).toBe(422);
    expect(h.db.taskDependency.create).not.toHaveBeenCalled();
  });

  it("creates under a project lock and writes one audit row on the waiting task", async () => {
    const res = await createRoute(json("/x", "POST", body));
    expect(res.status).toBe(201);
    expect(String((h.db.$executeRaw.mock.calls[0] as unknown as [TemplateStringsArray])[0].join("?"))).toContain("pg_advisory_xact_lock");
    expect(h.db.taskDependency.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ project_id: "p1", predecessor_id: "b", successor_id: "c", type: "SS", lag_days: 2, created_by: "u-pm" }),
    });
    expect(h.audit).toHaveBeenCalledTimes(1);
    expect((h.audit.mock.calls[0] as unknown as [unknown, Record<string, unknown>])[1]).toMatchObject({ action: "ADD TASK DEPENDENCY", entity_type: "task", entity_id: "c" });
  });
});

describe("PATCH / DELETE /api/tasks/dependencies/:id", () => {
  it("409 when stale, 400 when nothing changes, 404 unknown", async () => {
    expect((await patchRoute(json("/x", "PATCH", { lag_days: 3, expected_updated_at: "2026-11-01T00:00:00.000Z" }), params("d1"))).status).toBe(409);
    expect((await patchRoute(json("/x", "PATCH", { lag_days: 0 }), params("d1"))).status).toBe(400);
    expect((await patchRoute(json("/x", "PATCH", {}), params("d1"))).status).toBe(400);
    expect((await deleteRoute(json("/x", "DELETE"), params("nope"))).status).toBe(404);
    expect(h.db.taskDependency.update).not.toHaveBeenCalled();
  });

  it("updates lag, deletes, and both are audited", async () => {
    const res = await patchRoute(json("/x", "PATCH", { lag_days: 3, expected_updated_at: T0.toISOString() }), params("d1"));
    expect(res.status).toBe(200);
    expect(h.db.taskDependency.update).toHaveBeenCalledWith({ where: { id: "d1" }, data: { type: "FS", lag_days: 3 } });
    expect((await deleteRoute(json("/x", "DELETE"), params("d1"))).status).toBe(200);
    expect(h.db.taskDependency.delete).toHaveBeenCalledWith({ where: { id: "d1" } });
    expect(h.audit.mock.calls.map((c) => (c as unknown as [unknown, { action: string }])[1].action)).toEqual(["UPDATE TASK DEPENDENCY", "REMOVE TASK DEPENDENCY"]);
  });

  it("403 for someone who cannot manage the tasks", async () => {
    h.canManage.mockResolvedValue(false);
    expect((await deleteRoute(json("/x", "DELETE"), params("d1"))).status).toBe(403);
    expect(h.db.taskDependency.delete).not.toHaveBeenCalled();
  });
});

describe("preview and cascade", () => {
  it("preview lists moves and a signature without writing", async () => {
    const res = await previewRoute(json("/x", "POST", { task_id: "a", start_date: "2027-01-03", due_date: "2027-01-07" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.moves).toEqual([expect.objectContaining({ task_id: "b", to_start: "2027-01-08", to_due: "2027-01-10" })]);
    expect(body.signature).toBe("b:2027-01-08:2027-01-10");
    expect(h.db.task.update).not.toHaveBeenCalled();
  });

  it("preview: 400 without dates or with due before start", async () => {
    expect((await previewRoute(json("/x", "POST", { task_id: "a", start_date: "", due_date: "2027-01-07" }))).status).toBe(400);
    expect((await previewRoute(json("/x", "POST", { task_id: "a", start_date: "2027-01-09", due_date: "2027-01-07" }))).status).toBe(400);
  });

  it("preview reports tasks the user cannot move", async () => {
    h.canManage.mockImplementation(async (...a: unknown[]) => (a[1] as { id: string }).id !== "b");
    const body = await (await previewRoute(json("/x", "POST", { task_id: "a", start_date: "2027-01-03", due_date: "2027-01-07" }))).json();
    expect(body.forbidden).toEqual([{ task_id: "b", task_name: "B" }]);
  });

  it("cascade follows the saved dates, moves in one transaction, audits once, never touches baseline", async () => {
    tasks[0] = t("a", "2027-01-03", "2027-01-07");
    const res = await cascadeRoute(json("/x", "POST", { task_id: "a", only: ["b"], signature: "b:2027-01-08:2027-01-10", reason: "vendor late" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ moved: 1 });
    expect(h.db.task.update).toHaveBeenCalledTimes(1);
    expect(h.db.task.update).toHaveBeenCalledWith({ where: { id: "b" }, data: { start_date: "2027-01-08", due_date: "2027-01-10" } });
    expect(h.recompute).toHaveBeenCalledWith("p1");
    expect(h.audit).toHaveBeenCalledTimes(1);
    expect((h.audit.mock.calls[0] as unknown as [unknown, Record<string, unknown>])[1]).toMatchObject({ action: "SHIFT FOLLOWING TASKS", reason: "vendor late" });
  });

  it("cascade: 409 when the result differs from the preview, 403 when a task cannot be moved", async () => {
    tasks[0] = t("a", "2027-01-03", "2027-01-07");
    expect((await cascadeRoute(json("/x", "POST", { task_id: "a", only: ["b"], signature: "b:2027-01-09:2027-01-11" }))).status).toBe(409);
    h.canManage.mockImplementation(async (...a: unknown[]) => (a[1] as { id: string }).id !== "b");
    expect((await cascadeRoute(json("/x", "POST", { task_id: "a", only: ["b"], signature: "b:2027-01-08:2027-01-10" }))).status).toBe(403);
    expect(h.db.task.update).not.toHaveBeenCalled();
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("cascade with nothing to move is a no-op", async () => {
    const res = await cascadeRoute(json("/x", "POST", { task_id: "a", only: ["b"], signature: "" }));
    expect(await res.json()).toMatchObject({ moved: 0 });
    expect(h.audit).not.toHaveBeenCalled();
  });
});

describe("user picks which tasks shift", () => {
  it("cascade requires at least one chosen task", async () => {
    expect((await cascadeRoute(json("/x", "POST", { task_id: "a", only: [], signature: "" }))).status).toBe(400);
    expect((await cascadeRoute(json("/x", "POST", { task_id: "a", signature: "" }))).status).toBe(400);
    expect(h.db.task.update).not.toHaveBeenCalled();
  });

  it("unchosen linked tasks stay; only the chosen one moves", async () => {
    tasks = [t("a", "2027-01-03", "2027-01-07"), t("b", "2027-01-06", "2027-01-08"), t("c", "2027-01-06", "2027-01-06")];
    deps = [d("d1", "a", "b"), d("d2", "a", "c")];
    const preview = await (await previewRoute(json("/x", "POST", { task_id: "a", start_date: "2027-01-03", due_date: "2027-01-07", only: ["c"] }))).json();
    expect(preview.moves.map((m: { task_id: string }) => m.task_id)).toEqual(["c"]);
    const res = await cascadeRoute(json("/x", "POST", { task_id: "a", only: ["c"], signature: preview.signature }));
    expect(await res.json()).toMatchObject({ moved: 1 });
    expect(h.db.task.update).toHaveBeenCalledTimes(1);
    expect(h.db.task.update).toHaveBeenCalledWith({ where: { id: "c" }, data: { start_date: "2027-01-08", due_date: "2027-01-08" } });
  });
});

describe("dependencyFlags (Tasks page badges)", () => {
  it("counts predecessors and flags a successor that starts too early", async () => {
    tasks[1] = t("b", "2027-01-03", "2027-01-08"); // a ends 01-05 → b should start ≥ 01-06
    deps = [d("d1", "a", "b"), d("d2", "c", "b", { type: "SS" })];
    h.db.task.findMany.mockImplementation(async () => tasks);
    const flags = await dependencyFlags(["a", "b"]);
    expect(flags.get("b")).toEqual({ waiting_on: 2, date_conflict: true });
    expect(flags.has("a")).toBe(false);
  });

  it("does not query when the list is empty", async () => {
    expect((await dependencyFlags([])).size).toBe(0);
    expect(h.db.taskDependency.findMany).not.toHaveBeenCalled();
  });
});
