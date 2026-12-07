import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Admin-editable limits + rate limiting: service, guard และ route ด้วย DB จำลอง
 * ตรวจ: ค่า override/ค่าเริ่มต้น, cache, 429 + Retry-After, fail-open, Admin เท่านั้น (403), 404/400, audit
 */
const h = vi.hoisted(() => {
  const db = {
    appLimit: {
      findMany: vi.fn(async (_args?: unknown) => [] as unknown[]),
      findUnique: vi.fn(async (_args?: unknown) => null as unknown),
      upsert: vi.fn(async (_args?: unknown) => ({})),
      deleteMany: vi.fn(async (_args?: unknown) => ({ count: 1 })),
    },
    rateLimitHit: { deleteMany: vi.fn(async (_args?: unknown) => ({ count: 4 })) },
    $queryRaw: vi.fn(async (..._args: unknown[]) => [{ count: 1 }] as { count: number }[]),
  };
  return { db, ctx: { current: null as null | Record<string, unknown> }, audit: vi.fn(async (..._args: unknown[]) => {}) };
});

vi.mock("@/lib/prisma", () => ({ prisma: h.db }));
vi.mock("@/app/api/auth/[...nextauth]/route", () => ({ authOptions: {} }));
vi.mock("@/lib/logger", () => ({ audit: h.audit, logActivity: vi.fn(async () => {}) }));
vi.mock("@/lib/permissions", async (orig) => {
  const real = await orig<typeof import("@/lib/permissions")>();
  return { ...real, getSessionContext: vi.fn(async () => h.ctx.current) };
});

import { NextRequest } from "next/server";
import {
  canManageLimits,
  checkRateLimit,
  getQuota,
  getRateRule,
  invalidateLimitCache,
  listLimits,
  purgeRateLimitHits,
  resetLimit,
  setLimit,
} from "@/lib/limitService";
import { enforceRateLimit, clientIp } from "@/lib/rateLimitGuard";
import { GET as listRoute } from "@/app/api/admin/limits/route";
import { DELETE as resetRoute, PUT as putRoute } from "@/app/api/admin/limits/[key]/route";
import type { SessionContext } from "@/lib/permissions";

const base = { token: "", email: "x@co.th", department: "IT", isAdmin: false };
const admin = { ...base, id: "u-admin", role_system: "Admin", isAdmin: true } as unknown as SessionContext;
const superAdmin = { ...base, id: "u-super", role_system: "Super Admin", isAdmin: true } as unknown as SessionContext;
// จัดการผู้ใช้ได้ทั้งองค์กร แต่ไม่ใช่ Admin → แก้ limit ไม่ได้
const globalManager = { ...base, id: "u-mgr", role_system: "MD" } as unknown as SessionContext;
const member = { ...base, id: "u1", role_system: "Engineer" } as unknown as SessionContext;
const pending = { ...base, id: "u-p", role_system: "pending" } as unknown as SessionContext;

const keyCtx = (key: string) => ({ params: Promise.resolve({ key }) });
const req = (method: string, data?: unknown) =>
  new NextRequest("http://localhost/api/admin/limits/x", {
    method,
    body: data === undefined ? undefined : JSON.stringify(data),
    headers: data === undefined ? {} : { "content-type": "application/json", "content-length": String(JSON.stringify(data).length) },
  });

beforeEach(() => {
  vi.clearAllMocks();
  invalidateLimitCache();
  h.db.appLimit.findMany.mockResolvedValue([]);
  h.db.appLimit.findUnique.mockResolvedValue(null);
  h.db.$queryRaw.mockResolvedValue([{ count: 1 }]);
  h.ctx.current = admin as unknown as Record<string, unknown>;
});

describe("reading limits", () => {
  it("uses defaults, then admin overrides, cached until invalidated", async () => {
    expect(await getQuota("line_contact_daily")).toBe(3);
    h.db.appLimit.findMany.mockResolvedValue([{ key: "quota.line_contact_daily", value: 5, window_sec: null }]);
    expect(await getQuota("line_contact_daily")).toBe(3); // ยังใช้ cache
    invalidateLimitCache();
    expect(await getQuota("line_contact_daily")).toBe(5);
    expect(h.db.appLimit.findMany).toHaveBeenCalledTimes(2);
  });
  it("falls back to defaults when the DB fails", async () => {
    h.db.appLimit.findMany.mockRejectedValueOnce(new Error("db down"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await getRateRule("mail_send")).toEqual({ value: 20, window_sec: 3600 });
    spy.mockRestore();
  });
});

describe("checkRateLimit / enforceRateLimit", () => {
  it("allows up to the limit, then 429 with Retry-After and no numbers in the message", async () => {
    h.db.appLimit.findMany.mockResolvedValue([{ key: "rate.search", value: 10, window_sec: 60 }]);
    h.db.$queryRaw.mockResolvedValueOnce([{ count: 10 }]);
    expect(await enforceRateLimit("search", "u1")).toBeNull();
    h.db.$queryRaw.mockResolvedValueOnce([{ count: 11 }]);
    const res = await enforceRateLimit("search", "u1");
    expect(res?.status).toBe(429);
    const retry = Number(res!.headers.get("Retry-After"));
    expect(retry).toBeGreaterThanOrEqual(1);
    expect(retry).toBeLessThanOrEqual(60);
    const body = await res!.json();
    expect(body.message).toMatch(/Too many requests/);
    expect(body.message).not.toMatch(/10/);
  });
  it("marks only the first blocked hit in a window (LINE warns once)", async () => {
    h.db.$queryRaw.mockResolvedValueOnce([{ count: 61 }]);
    expect(await checkRateLimit("line_webhook", "Uabc")).toMatchObject({ ok: false, first_block: true });
    h.db.$queryRaw.mockResolvedValueOnce([{ count: 62 }]);
    expect(await checkRateLimit("line_webhook", "Uabc")).toMatchObject({ ok: false, first_block: false });
  });
  it("hashes the subject into the bucket and never stores it raw", async () => {
    await checkRateLimit("mail_send", "secret-user-id");
    const args = h.db.$queryRaw.mock.calls[0];
    const values = args.slice(1).map(String).join(" ");
    expect(values).toMatch(/rate\.mail_send:[0-9a-f]{32}/);
    expect(values).not.toContain("secret-user-id");
  });
  it("fails open when the counter is unavailable, and skips when there is no subject", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    h.db.$queryRaw.mockRejectedValueOnce(new Error("db down"));
    expect(await checkRateLimit("mail_send", "u1")).toEqual({ ok: true });
    spy.mockRestore();
    expect(await checkRateLimit("mail_send", null)).toEqual({ ok: true });
    expect(h.db.$queryRaw).toHaveBeenCalledTimes(1);
  });
  it("purges counters older than one day", async () => {
    const now = new Date("2026-12-07T00:00:00Z");
    expect(await purgeRateLimitHits(now)).toBe(4);
    expect(h.db.rateLimitHit.deleteMany).toHaveBeenCalledWith({ where: { window_start: { lt: new Date("2026-12-06T00:00:00Z") } } });
  });
  it("reads the client IP from proxy headers", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": "1.2.3.4, 10.0.0.1" }))).toBe("1.2.3.4");
    expect(clientIp(new Headers({ "x-real-ip": "5.6.7.8" }))).toBe("5.6.7.8");
    expect(clientIp(new Headers())).toBeNull();
  });
});

describe("who can manage limits", () => {
  it("only active Admin / Super Admin", () => {
    expect(canManageLimits(admin)).toBe(true);
    expect(canManageLimits(superAdmin)).toBe(true);
    expect(canManageLimits(globalManager)).toBe(false);
    expect(canManageLimits(member)).toBe(false);
    expect(canManageLimits(pending)).toBe(false);
    expect(canManageLimits(null)).toBe(false);
  });
  it("403 for non-admins on every route and service call", async () => {
    for (const who of [globalManager, member, pending]) {
      h.ctx.current = who as unknown as Record<string, unknown>;
      expect((await listRoute()).status).toBe(403);
      expect((await putRoute(req("PUT", { value: 5 }), keyCtx("rate.mail_send"))).status).toBe(403);
      expect((await resetRoute(req("DELETE"), keyCtx("rate.mail_send"))).status).toBe(403);
      expect((await resetRoute(req("DELETE"), keyCtx("rate.nope"))).status).toBe(403);
      expect((await setLimit(who, "rate.mail_send", { value: 5 })).ok).toBe(false);
    }
    expect(h.db.appLimit.upsert).not.toHaveBeenCalled();
    expect(h.audit).not.toHaveBeenCalled();
  });
  it("401 without a session", async () => {
    h.ctx.current = null;
    expect((await listRoute()).status).toBe(401);
    expect((await putRoute(req("PUT", { value: 5 }), keyCtx("rate.mail_send"))).status).toBe(401);
  });
});

describe("listing and editing (admin)", () => {
  it("lists every limit with current value, default and who changed it", async () => {
    h.db.appLimit.findMany.mockResolvedValue([
      { key: "rate.mail_send", value: 5, window_sec: 600, updated_at: new Date("2026-12-07T01:00:00Z"), updater: { name_en: "Ann", name_th: "", email: "a@co.th" } },
    ]);
    const r = await listLimits(admin);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const mail = r.data.find((x) => x.key === "rate.mail_send")!;
    expect(mail).toMatchObject({ kind: "rate", value: 5, window_sec: 600, default: 20, window_default: 3600, overridden: true, updated_by_name: "Ann" });
    expect(r.data.find((x) => x.key === "quota.template_tasks")).toMatchObject({ kind: "quota", value: 400, overridden: false, window_sec: null });
    const res = await listRoute();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });
  it("saves an override, invalidates the cache and audits UPDATE LIMIT", async () => {
    expect(await getQuota("template_tasks")).toBe(400); // เติม cache
    const res = await putRoute(req("PUT", { value: 100, reason: "Smaller templates" }), keyCtx("quota.template_tasks"));
    expect(res.status).toBe(200);
    expect(h.db.appLimit.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { key: "quota.template_tasks" }, update: { value: 100, window_sec: null, updated_by: "u-admin" } })
    );
    expect(h.audit).toHaveBeenCalledWith(
      admin,
      expect.objectContaining({
        action: "UPDATE LIMIT",
        entity_type: "system",
        entity_id: "quota.template_tasks",
        reason: "Smaller templates",
        details: expect.objectContaining({ before: { value: 400 }, after: { value: 100 } }),
      })
    );
    h.db.appLimit.findMany.mockResolvedValue([{ key: "quota.template_tasks", value: 100, window_sec: null }]);
    expect(await getQuota("template_tasks")).toBe(100); // cache ถูกล้าง
  });
  it("edits a rate rule's count and period", async () => {
    const r = await setLimit(superAdmin, "rate.mail_send", { value: 5, window_sec: 600 });
    expect(r).toEqual({ ok: true, data: { key: "rate.mail_send", value: 5, window_sec: 600 } });
  });
  it("404 for an unknown key, 400 out of range / nothing changed / bad payload", async () => {
    expect((await putRoute(req("PUT", { value: 5 }), keyCtx("rate.nope"))).status).toBe(404);
    const low = await putRoute(req("PUT", { value: 5 }), keyCtx("quota.template_tasks"));
    expect(low.status).toBe(400);
    expect((await low.json()).message).toMatch(/10–1000/);
    expect((await putRoute(req("PUT", { value: 20, window_sec: 10 }), keyCtx("rate.mail_send"))).status).toBe(400);
    expect((await putRoute(req("PUT", { value: 400 }), keyCtx("quota.template_tasks"))).status).toBe(400); // เท่าค่าปัจจุบัน
    expect((await putRoute(req("PUT", { value: "abc" }), keyCtx("quota.template_tasks"))).status).toBe(400);
    expect(h.db.appLimit.upsert).not.toHaveBeenCalled();
  });
  it("reset (or setting the default) removes the override and is audited", async () => {
    h.db.appLimit.findUnique.mockResolvedValue({ key: "rate.mail_send", value: 5, window_sec: 600 });
    const res = await resetRoute(req("DELETE", { reason: "Back to normal" }), keyCtx("rate.mail_send"));
    expect(res.status).toBe(200);
    expect(h.db.appLimit.deleteMany).toHaveBeenCalledWith({ where: { key: "rate.mail_send" } });
    expect(h.db.appLimit.upsert).not.toHaveBeenCalled();
    expect(h.audit).toHaveBeenCalledWith(admin, expect.objectContaining({ reason: "Back to normal", details: expect.objectContaining({ meta: { key: "rate.mail_send", default: true } }) }));
    // ไม่มี body ก็ reset ได้
    expect((await resetLimit(admin, "rate.mail_send")).ok).toBe(true);
  });
});
