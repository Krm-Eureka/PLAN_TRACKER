import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Saved Views (เฟส 3a): service + route ด้วย DB จำลอง
 * ตรวจ: 401/403/404/409/422, กติกาการแชร์, ค่าเริ่มต้นหายเมื่อเลิกแชร์, audit เฉพาะ view ที่แชร์
 */
const T0 = new Date("2026-12-01T00:00:00.000Z");
const h = vi.hoisted(() => {
  const db = {
    savedView: {
      findMany: vi.fn(),
      findFirst: vi.fn(async () => null as unknown),
      findUnique: vi.fn(),
      count: vi.fn(async () => 0),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(async () => ({})),
    },
    savedViewDefault: { findUnique: vi.fn(async () => null as unknown), upsert: vi.fn(async () => ({})), deleteMany: vi.fn(async () => ({ count: 0 })) },
    $transaction: vi.fn(),
  };
  return {
    db,
    ctx: { current: null as null | Record<string, unknown> },
    canShare: vi.fn(async () => false),
    audit: vi.fn(async () => {}),
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: h.db }));
vi.mock("@/app/api/auth/[...nextauth]/route", () => ({ authOptions: {} }));
vi.mock("@/lib/logger", () => ({ audit: h.audit, logActivity: vi.fn(async () => {}) }));
vi.mock("@/lib/permissions", async (orig) => {
  const real = await orig<typeof import("@/lib/permissions")>();
  return { ...real, getSessionContext: vi.fn(async () => h.ctx.current), canShareSavedViews: h.canShare };
});

import { NextRequest } from "next/server";
import { GET as listRoute, POST as createRoute } from "@/app/api/saved-views/route";
import { DELETE as deleteRoute, PATCH as patchRoute } from "@/app/api/saved-views/[id]/route";
import { PUT as defaultRoute } from "@/app/api/saved-views/default/route";
import { defaultSavedView } from "@/lib/savedViewService";

const member = { id: "u1", token: "", email: "m@co.th", department: "IT", role_system: "member", isAdmin: false };
const admin = { ...member, id: "u-admin", role_system: "Admin", isAdmin: true };
const row = (over: Record<string, unknown> = {}) => ({
  id: "v1",
  page: "projects",
  name: "Overdue",
  query: "status=overdue",
  visibility: "PRIVATE",
  owner_id: "u1",
  updated_at: T0,
  owner: { name_en: "Owner", name_th: "", nickname: null },
  ...over,
});

const req = (url: string, method = "GET", body?: unknown) =>
  new NextRequest(`http://localhost${url}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { "content-type": "application/json" } });
const idCtx = (id = "v1") => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  h.ctx.current = member;
  h.canShare.mockResolvedValue(false);
  h.db.savedView.findFirst.mockResolvedValue(null);
  h.db.savedView.count.mockResolvedValue(0);
  h.db.savedViewDefault.findUnique.mockResolvedValue(null);
  h.db.$transaction.mockImplementation(async (fn: (tx: typeof h.db) => unknown) => fn(h.db));
  h.db.savedView.create.mockImplementation(async (a: { data: Record<string, unknown> }) => row({ ...a.data }));
  h.db.savedView.update.mockImplementation(async (a: { data: Record<string, unknown> }) => row({ ...a.data }));
});

describe("auth", () => {
  it("401 without a session, 403 for pending accounts", async () => {
    h.ctx.current = null;
    expect((await listRoute(req("/api/saved-views?page=projects"))).status).toBe(401);
    expect((await createRoute(req("/api/saved-views", "POST", {}))).status).toBe(401);
    expect((await patchRoute(req("/api/saved-views/v1", "PATCH", { name: "x" }), idCtx())).status).toBe(401);
    expect((await deleteRoute(req("/api/saved-views/v1", "DELETE"), idCtx())).status).toBe(401);
    expect((await defaultRoute(req("/api/saved-views/default", "PUT", { page: "projects", view_id: null }))).status).toBe(401);
    h.ctx.current = { ...member, role_system: "pending" };
    expect((await listRoute(req("/api/saved-views?page=projects"))).status).toBe(403);
  });
  it("400 for an unknown page", async () => {
    expect((await listRoute(req("/api/saved-views?page=nope"))).status).toBe(400);
  });
});

describe("list", () => {
  it("returns own + shared views, mine first, and only a visible default", async () => {
    h.db.savedView.findMany.mockResolvedValue([row({ id: "s", name: "A shared", owner_id: "u2", visibility: "ORG" }), row({ id: "m", name: "Z mine" })]);
    h.db.savedViewDefault.findUnique.mockResolvedValue({ view_id: "s" });
    const body = await (await listRoute(req("/api/saved-views?page=projects"))).json();
    expect(body.views.map((v: { id: string }) => v.id)).toEqual(["m", "s"]);
    expect(body.views[1]).toMatchObject({ is_mine: false, can_edit: false, owner_name: "Owner" });
    expect(body.default_id).toBe("s");
    expect(h.db.savedView.findMany.mock.calls[0][0].where).toEqual({ page: "projects", OR: [{ owner_id: "u1" }, { visibility: "ORG" }] });
  });
});

describe("create", () => {
  const payload = { page: "projects", name: "Overdue", query: "status=overdue&page=4&sv=x", visibility: "PRIVATE" };
  it("stores the canonical query with a UUIDv7 id, no audit for private views", async () => {
    const res = await createRoute(req("/api/saved-views", "POST", payload));
    expect(res.status).toBe(201);
    const data = h.db.savedView.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ owner_id: "u1", page: "projects", query: "status=overdue", visibility: "PRIVATE" });
    expect(data.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    expect(h.audit).not.toHaveBeenCalled();
  });
  it("can make it the default in the same step", async () => {
    await createRoute(req("/api/saved-views", "POST", { ...payload, make_default: true }));
    expect(h.db.savedViewDefault.upsert).toHaveBeenCalled();
  });
  it("403 when sharing without permission; shared views are audited", async () => {
    expect((await createRoute(req("/api/saved-views", "POST", { ...payload, visibility: "ORG" }))).status).toBe(403);
    h.canShare.mockResolvedValue(true);
    expect((await createRoute(req("/api/saved-views", "POST", { ...payload, visibility: "ORG" }))).status).toBe(201);
    expect(h.audit).toHaveBeenCalledWith(member, expect.objectContaining({ action: "CREATE SHARED VIEW", entity_type: "saved_view" }));
  });
  it("409 on a duplicate name (any case), also from the DB unique index", async () => {
    h.db.savedView.findFirst.mockResolvedValueOnce({ id: "other" });
    expect((await createRoute(req("/api/saved-views", "POST", payload))).status).toBe(409);
    h.db.savedView.create.mockRejectedValueOnce(Object.assign(new Error("dup"), { code: "P2002", meta: { target: ["owner_id", "page", "name"] } }));
    expect((await createRoute(req("/api/saved-views", "POST", payload))).status).toBe(409);
  });
  it("422 when over the limit", async () => {
    h.db.savedView.count.mockResolvedValue(30);
    const res = await createRoute(req("/api/saved-views", "POST", payload));
    expect(res.status).toBe(422);
  });
});

describe("update / delete", () => {
  it("404 for someone else's private view (not revealed), 403 for someone else's shared view", async () => {
    h.db.savedView.findUnique.mockResolvedValue(row({ owner_id: "u2" }));
    expect((await patchRoute(req("/api/saved-views/v1", "PATCH", { name: "x" }), idCtx())).status).toBe(404);
    expect((await deleteRoute(req("/api/saved-views/v1", "DELETE"), idCtx())).status).toBe(404);
    h.db.savedView.findUnique.mockResolvedValue(row({ owner_id: "u2", visibility: "ORG" }));
    expect((await patchRoute(req("/api/saved-views/v1", "PATCH", { name: "x" }), idCtx())).status).toBe(403);
    expect((await deleteRoute(req("/api/saved-views/v1", "DELETE"), idCtx())).status).toBe(403);
  });
  it("admins can edit and delete others' shared views (audited)", async () => {
    h.ctx.current = admin;
    h.db.savedView.findUnique.mockResolvedValue(row({ owner_id: "u2", visibility: "ORG" }));
    expect((await patchRoute(req("/api/saved-views/v1", "PATCH", { name: "Renamed" }), idCtx())).status).toBe(200);
    expect(h.audit).toHaveBeenCalledWith(admin, expect.objectContaining({ action: "UPDATE SHARED VIEW", details: expect.objectContaining({ changed_fields: ["name"] }) }));
    expect((await deleteRoute(req("/api/saved-views/v1", "DELETE"), idCtx())).status).toBe(200);
    expect(h.audit).toHaveBeenCalledWith(admin, expect.objectContaining({ action: "DELETE SHARED VIEW" }));
  });
  it("making a shared view private removes other people's defaults", async () => {
    h.db.savedView.findUnique.mockResolvedValue(row({ visibility: "ORG" }));
    expect((await patchRoute(req("/api/saved-views/v1", "PATCH", { visibility: "PRIVATE" }), idCtx())).status).toBe(200);
    expect(h.db.savedViewDefault.deleteMany).toHaveBeenCalledWith({ where: { view_id: "v1", user_id: { not: "u1" } } });
  });
  it("sharing needs permission; renaming into an existing name is 409", async () => {
    h.db.savedView.findUnique.mockResolvedValue(row());
    expect((await patchRoute(req("/api/saved-views/v1", "PATCH", { visibility: "ORG" }), idCtx())).status).toBe(403);
    h.db.savedView.findFirst.mockResolvedValueOnce({ id: "v9" });
    expect((await patchRoute(req("/api/saved-views/v1", "PATCH", { name: "Taken" }), idCtx())).status).toBe(409);
  });
  it("updating the query stores it canonical; private edits are not audited", async () => {
    h.db.savedView.findUnique.mockResolvedValue(row());
    await patchRoute(req("/api/saved-views/v1", "PATCH", { query: "status=done&zzz=1" }), idCtx());
    expect(h.db.savedView.update.mock.calls[0][0].data.query).toBe("status=done");
    expect(h.audit).not.toHaveBeenCalled();
  });
});

describe("default view", () => {
  it("sets a visible view on the same page, 404 otherwise, clears with null", async () => {
    h.db.savedView.findUnique.mockResolvedValue({ id: "v1", page: "projects", owner_id: "u2", visibility: "ORG" });
    expect((await defaultRoute(req("/api/saved-views/default", "PUT", { page: "projects", view_id: "v1" }))).status).toBe(200);
    expect(h.db.savedViewDefault.upsert).toHaveBeenCalled();
    expect((await defaultRoute(req("/api/saved-views/default", "PUT", { page: "tasks", view_id: "v1" }))).status).toBe(404);
    h.db.savedView.findUnique.mockResolvedValue({ id: "v1", page: "projects", owner_id: "u2", visibility: "PRIVATE" });
    expect((await defaultRoute(req("/api/saved-views/default", "PUT", { page: "projects", view_id: "v1" }))).status).toBe(404);
    const res = await defaultRoute(req("/api/saved-views/default", "PUT", { page: "projects", view_id: null }));
    expect(await res.json()).toMatchObject({ default_id: null });
    expect(h.db.savedViewDefault.deleteMany).toHaveBeenCalledWith({ where: { user_id: "u1", page: "projects" } });
  });
  it("defaultSavedView ignores views that are no longer visible", async () => {
    h.db.savedViewDefault.findUnique.mockResolvedValue({ view: { id: "v1", query: "a=1", owner_id: "u2", visibility: "PRIVATE" } });
    expect(await defaultSavedView(member as never, "projects")).toBeNull();
    h.db.savedViewDefault.findUnique.mockResolvedValue({ view: { id: "v1", query: "status=done", owner_id: "u1", visibility: "PRIVATE" } });
    expect(await defaultSavedView(member as never, "projects")).toEqual({ id: "v1", query: "status=done" });
    expect(await defaultSavedView(null, "projects")).toBeNull();
  });
});
