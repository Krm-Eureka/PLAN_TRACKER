import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Audit Trail (เฟส 1): logger v2 + masking, service (cursor / tail / history / dashboard), routes (สิทธิ์ / validation / export)
 */
const h = vi.hoisted(() => {
  const db = {
    log: { create: vi.fn(async (a: unknown) => a), findMany: vi.fn(async (_args?: unknown): Promise<unknown[]> => []), groupBy: vi.fn(async () => []) },
    user: { findMany: vi.fn(async () => []) },
    project: { findFirst: vi.fn() },
    projectIssue: { findUnique: vi.fn() },
  };
  const perms = {
    ctx: null as null | Record<string, unknown>,
    auditViewer: false,
    canViewProject: vi.fn(async () => true),
    canViewTask: vi.fn(async () => true),
    access: { all: false, ids: new Set<string>() } as { all: boolean; ids?: Set<string> },
  };
  return { db, perms };
});

vi.mock("@/lib/prisma", () => ({ prisma: h.db }));
vi.mock("@/app/api/auth/[...nextauth]/route", () => ({ authOptions: {} }));
vi.mock("@/lib/permissions", () => ({
  getSessionContext: vi.fn(async () => h.perms.ctx),
  getRolePermissions: vi.fn(async () => ({ viewScope: "NONE", userManageScope: "NONE" })),
  canViewAuditTrail: vi.fn(async (ctx: unknown) => !!ctx && h.perms.auditViewer),
  isActiveContext: (ctx: { id?: string; role_system?: string } | null) => !!ctx?.id && ctx.role_system !== "pending",
  canViewProject: h.perms.canViewProject,
  canViewTask: h.perms.canViewTask,
  getProjectAccess: vi.fn(async () => h.perms.access),
}));

import { NextRequest } from "next/server";
import { logActivity, prepareLogDetails } from "@/lib/logger";
import {
  buildAuditWhere,
  entityHistory,
  headCursorOf,
  historyWhere,
  listAuditLogs,
  recentActivityFor,
  tailAuditLogs,
  TAIL_MAX_ROWS,
} from "@/lib/auditLogService";
import { GET as listRoute } from "@/app/api/admin/activity/route";
import { GET as tailRoute } from "@/app/api/admin/activity/tail/route";
import { GET as exportRoute } from "@/app/api/admin/activity/export/route";
import { GET as historyRoute } from "@/app/api/audit/[entityType]/[entityId]/route";
import { decodeCursor, encodeCursor } from "@/utils/cursor";
import { REDACTED } from "@/utils/sensitive";

const me = { id: "u1", token: "", email: "a@co.th", department: "IT", division: "", role_system: "member", isAdmin: false };
const logRow = (i: number, over: Record<string, unknown> = {}) => ({
  id: `0193-${String(i).padStart(4, "0")}`,
  created_at: new Date(Date.UTC(2026, 11, 2, 0, 0, 100 - i)),
  action: "UPDATE TASK",
  project_id: "p1",
  project_name: "26M001 · Wiring",
  user_name: "A",
  user_email: "a@co.th",
  actor_id: "u1",
  entity_type: "task",
  entity_id: "t1",
  details: null,
  source: "WEB",
  ...over,
});
const get = (url: string) => new NextRequest(`http://localhost${url}`);

beforeEach(() => {
  vi.clearAllMocks();
  h.perms.ctx = me;
  h.perms.auditViewer = false;
  h.perms.access = { all: false, ids: new Set() };
  h.db.log.findMany.mockResolvedValue([]);
});

describe("logger", () => {
  it("stores details as v2 with secrets masked and reason kept", async () => {
    await logActivity("", {
      action: "UPDATE USER",
      project_id: "",
      project_name: "x",
      user_name: "A",
      user_email: "a@co.th",
      entity_type: "user",
      details: { role: { from: "member", to: "admin" }, access_token: "abc", note: "LINK-ABC123" },
      reason: "promotion",
    });
    const data = (h.db.log.create.mock.calls[0][0] as { data: Record<string, any> }).data;
    expect(data.details).toEqual({
      v: 2,
      before: { role: "member" },
      after: { role: "admin" },
      changed_fields: ["role"],
      meta: { access_token: REDACTED, note: "LINK-••••" },
      reason: "promotion",
    });
    expect(data.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("never throws when the insert fails", async () => {
    h.db.log.create.mockRejectedValueOnce(new Error("db down"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(logActivity("", { action: "X", project_id: "", project_name: "", user_name: "", user_email: "" })).resolves.toBeUndefined();
    spy.mockRestore();
  });

  it("prepareLogDetails returns undefined when empty", () => {
    expect(prepareLogDetails(null, null)).toBeUndefined();
  });
});

describe("auditLogService", () => {
  it("builds filters with Bangkok day range", () => {
    const w = buildAuditWhere({ from: "2026-12-01", to: "2026-12-02", actor: "u1", entity: "task", source: "LINE", q: "wire" }) as { AND: any[] };
    expect(w.AND[0]).toEqual({
      created_at: { gte: new Date("2026-11-30T17:00:00.000Z"), lte: new Date("2026-12-02T16:59:59.999Z") },
    });
    expect(w.AND).toContainEqual({ actor_id: "u1" });
    expect(w.AND).toContainEqual({ source: "LINE" });
    expect(buildAuditWhere({})).toEqual({});
  });

  it("pages with a keyset cursor and returns nextCursor only when more rows exist", async () => {
    h.db.log.findMany.mockResolvedValueOnce([logRow(1), logRow(2), logRow(3)]);
    const page = await listAuditLogs({}, { limit: 2 });
    expect(page.data.map((r) => r.id)).toEqual(["0193-0001", "0193-0002"]);
    expect(decodeCursor(page.nextCursor)?.id).toBe("0193-0002");
    expect(decodeCursor(page.headCursor)?.id).toBe("0193-0001");
    const call = h.db.log.findMany.mock.calls[0][0] as unknown as { take: number; orderBy: unknown };
    expect(call.take).toBe(3);
    expect(call.orderBy).toEqual([{ created_at: "desc" }, { id: "desc" }]);

    h.db.log.findMany.mockResolvedValueOnce([logRow(4)]);
    const next = await listAuditLogs({}, { cursor: page.nextCursor!, limit: 2 });
    expect(next.nextCursor).toBeNull();
    expect(next.headCursor).toBeUndefined();
    const where = (h.db.log.findMany.mock.calls[1][0] as unknown as { where: { AND: unknown[] } }).where;
    expect(JSON.stringify(where)).toContain('"lt"');
  });

  it("headCursor falls back to now with id 0 when empty", () => {
    const now = new Date("2026-12-02T00:00:00Z");
    expect(decodeCursor(headCursorOf([], now))).toEqual({ t: now.toISOString(), id: "0" });
  });

  it("masks secrets in legacy rows on read", async () => {
    h.db.log.findMany.mockResolvedValueOnce([logRow(1, { details: { password: "hunter2" } })]);
    const page = await listAuditLogs({}, { limit: 10 });
    expect(page.data[0].details).toEqual({ password: REDACTED });
  });

  it("tail returns newer rows and flags truncation", async () => {
    const since = { t: "2026-12-02T00:00:00.000Z", id: "0" };
    h.db.log.findMany.mockResolvedValueOnce([]);
    const empty = await tailAuditLogs({}, since);
    expect(empty).toMatchObject({ data: [], truncated: false });
    expect(decodeCursor(empty.cursor)).toEqual(since);

    h.db.log.findMany.mockResolvedValueOnce(Array.from({ length: TAIL_MAX_ROWS + 1 }, (_, i) => logRow(i)));
    const many = await tailAuditLogs({}, since);
    expect(many.truncated).toBe(true);
    expect(many.data).toHaveLength(TAIL_MAX_ROWS);
    expect(decodeCursor(many.cursor)?.id).toBe("0193-0000");
  });

  it("project history covers the project code and hides admin-only entities", () => {
    const w = JSON.stringify(historyWhere("project", "p1", "26M001"));
    expect(w).toContain('"in":["p1","26M001"]');
    expect(w).toContain('"notIn":["auth","role","user","line","system"]');
    expect(historyWhere("task", "t1")).toEqual({ entity_type: "task", entity_id: "t1" });
  });

  it("entityHistory returns null when the item is not visible", async () => {
    h.db.project.findFirst.mockResolvedValueOnce(null);
    expect(await entityHistory(me, "project", "nope", { limit: 10 })).toBeNull();

    h.db.project.findFirst.mockResolvedValueOnce({ id: "p1", project_code: "26M001" });
    h.perms.canViewProject.mockResolvedValueOnce(false);
    expect(await entityHistory(me, "project", "p1", { limit: 10 })).toBeNull();

    h.perms.canViewTask.mockResolvedValueOnce(false);
    expect(await entityHistory(me, "task", "t1", { limit: 10 })).toBeNull();

    h.db.projectIssue.findUnique.mockResolvedValueOnce({ id: "i1", project_id: "p9" });
    h.perms.canViewProject.mockResolvedValueOnce(false);
    expect(await entityHistory(me, "issue", "i1", { limit: 10 })).toBeNull();
    expect(h.perms.canViewProject).toHaveBeenLastCalledWith(me, "p9");

    expect(await entityHistory({ ...me, id: "" }, "task", "t1", { limit: 10 })).toBeNull();
  });

  it("dashboard activity: non-viewers see visible projects (no admin-only) plus their own actions", async () => {
    h.perms.access = { all: false, ids: new Set(["p1", "26M001"]) };
    await recentActivityFor(me, 20);
    const where = JSON.stringify((h.db.log.findMany.mock.calls[0][0] as unknown as { where: unknown }).where);
    expect(where).toContain('"in":["p1","26M001"]');
    expect(where).toContain('"notIn"');
    expect(where).toContain('{"actor_id":"u1"}');

    h.perms.auditViewer = true;
    await recentActivityFor(me, 20);
    expect((h.db.log.findMany.mock.calls[1][0] as unknown as { where?: unknown }).where).toBeUndefined();

    expect(await recentActivityFor(null)).toEqual([]);
  });
});

describe("audit routes", () => {
  it("admin activity: 401 without session, 403 for non-viewers, 400 for bad filters", async () => {
    h.perms.ctx = null;
    expect((await listRoute(get("/api/admin/activity"))).status).toBe(401);
    h.perms.ctx = me;
    expect((await listRoute(get("/api/admin/activity"))).status).toBe(403);
    expect((await tailRoute(get("/api/admin/activity/tail?since=x"))).status).toBe(403);
    expect((await exportRoute(get("/api/admin/activity/export"))).status).toBe(403);
    h.perms.auditViewer = true;
    expect((await listRoute(get("/api/admin/activity?entity=hacker"))).status).toBe(400);
    expect((await listRoute(get("/api/admin/activity?limit=999"))).status).toBe(400);
    expect((await listRoute(get("/api/admin/activity?from=02/12/2026"))).status).toBe(400);
  });

  it("admin activity: first page includes filter options and headCursor", async () => {
    h.perms.auditViewer = true;
    h.db.log.findMany.mockResolvedValueOnce([logRow(1)]);
    const res = await listRoute(get("/api/admin/activity?source=WEB"));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.data).toHaveLength(1);
    expect(body.filters).toEqual({ actions: [], actors: [] });
    expect(body.headCursor).toBeTruthy();
  });

  it("tail: rejects a broken since cursor", async () => {
    h.perms.auditViewer = true;
    expect((await tailRoute(get("/api/admin/activity/tail"))).status).toBe(400);
    expect((await tailRoute(get("/api/admin/activity/tail?since=garbage"))).status).toBe(400);
    const since = encodeCursor({ created_at: new Date(), id: "0" });
    const ok = await tailRoute(get(`/api/admin/activity/tail?since=${since}`));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("Cache-Control")).toBe("no-store");
  });

  it("export CSV blocks formulas and records who exported", async () => {
    h.perms.auditViewer = true;
    h.db.log.findMany.mockResolvedValueOnce([logRow(1, { project_name: "=HYPERLINK(\"http://x\")" })]);
    const res = await exportRoute(get("/api/admin/activity/export?format=csv&entity=task"));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/csv");
    const text = await res.text();
    expect(text.split("\r\n")[0]).toContain("time_bangkok");
    expect(text).toContain(`"'=HYPERLINK(""http://x"")"`);
    const logged = (h.db.log.create.mock.calls.at(-1)![0] as { data: Record<string, any> }).data;
    expect(logged.action).toBe("EXPORT AUDIT LOG");
    expect(logged.entity_type).toBe("system");
    expect(logged.details.meta).toMatchObject({ format: "csv", rows: 1, truncated: false, filters: { entity: "task" } });
  });

  it("export XLSX returns a workbook", async () => {
    h.perms.auditViewer = true;
    h.db.log.findMany.mockResolvedValueOnce([logRow(1)]);
    const res = await exportRoute(get("/api/admin/activity/export?format=xlsx"));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("spreadsheetml");
    const buf = new Uint8Array(await res.arrayBuffer());
    expect(String.fromCharCode(buf[0], buf[1])).toBe("PK");
  });

  it("entity history: 404 for unknown types or invisible items, 200 when visible", async () => {
    const params = (entityType: string, entityId: string) => ({ params: Promise.resolve({ entityType, entityId }) });
    expect((await historyRoute(get("/api/audit/user/u1"), params("user", "u1"))).status).toBe(404);

    h.perms.canViewTask.mockResolvedValueOnce(false);
    expect((await historyRoute(get("/api/audit/task/t1"), params("task", "t1"))).status).toBe(404);

    h.db.log.findMany.mockResolvedValueOnce([logRow(1)]);
    const ok = await historyRoute(get("/api/audit/task/t1"), params("task", "t1"));
    expect(ok.status).toBe(200);
    expect((await ok.json()).data[0].entity_id).toBe("t1");

    h.perms.ctx = null;
    expect((await historyRoute(get("/api/audit/task/t1"), params("task", "t1"))).status).toBe(401);
  });
});
