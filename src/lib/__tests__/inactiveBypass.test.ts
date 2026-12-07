import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * บัญชีที่ยังไม่ active (pending / ไม่มีแถว User) ต้องโดนปฏิเสธที่ route ทันที
 * — ก่อนแตะ DB, Google หรือ LINE — แม้ JWT (อายุ ≤ 5 นาที) ยังบอกว่าเป็น member
 */
const h = vi.hoisted(() => ({
  ctx: { current: null as unknown },
  touched: [] as string[],
}));

// DB / Google / mail: ถ้าถูกเรียกแปลว่าหลุดผ่านการตรวจ — บันทึกไว้แล้วโยน error
vi.mock("@/lib/prisma", () => ({
  prisma: new Proxy(
    {},
    {
      get(_t, model) {
        h.touched.push(`prisma.${String(model)}`);
        throw new Error(`prisma.${String(model)} must not be reached`);
      },
    }
  ),
}));
vi.mock("@/lib/googleMail", () => ({
  sendCleanReply: vi.fn(async () => {
    h.touched.push("sendCleanReply");
    return {};
  }),
  getThread: vi.fn(),
}));
vi.mock("axios", () => {
  const fail = vi.fn(async () => {
    h.touched.push("axios");
    throw new Error("axios must not be reached");
  });
  const instance = { get: fail, post: fail, interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } } };
  return { default: { ...instance, create: () => instance } };
});
vi.mock("next-auth/next", () => ({ getServerSession: vi.fn() }));
vi.mock("@/app/api/auth/[...nextauth]/route", () => ({ authOptions: {} }));
vi.mock("@/lib/permissions", async (orig) => {
  const real = await orig<typeof import("@/lib/permissions")>();
  return { ...real, getSessionContext: vi.fn(async () => h.ctx.current) };
});

import { denyInactive } from "@/lib/adminGuard";
import { canViewReports, type SessionContext } from "@/lib/permissions";

const pending: SessionContext = {
  id: "u-p",
  token: "",
  email: "p@co.th",
  department: "IT",
  role_system: "pending",
  isAdmin: false,
};
const noUserRow: SessionContext = { ...pending, id: "", role_system: "pending" };

const params = (id = "x") => ({ params: Promise.resolve({ id }) });
const get = (url: string) => new NextRequest(`http://localhost${url}`);
const send = (url: string, method: string, body: unknown = {}) =>
  new NextRequest(`http://localhost${url}`, {
    method,
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });

type Call = [string, () => Promise<Response>];
const calls: Call[] = [
  ["POST /api/mail/send", async () => (await import("@/app/api/mail/send/route")).POST(send("/api/mail/send", "POST", { to: "a@co.th", subject: "s", htmlBody: "b" }))],
  ["GET /api/mail/thread", async () => (await import("@/app/api/mail/thread/route")).GET(get("/api/mail/thread?threadId=t"))],
  ["GET /api/chat/spaces", async () => (await import("@/app/api/chat/spaces/route")).GET(get("/api/chat/spaces"))],
  ["POST /api/chat/spaces/create", async () => (await import("@/app/api/chat/spaces/create/route")).POST(send("/api/chat/spaces/create", "POST", { targetUser: "users/1" }))],
  ["GET /api/chat/messages", async () => (await import("@/app/api/chat/messages/route")).GET(get("/api/chat/messages?spaceId=spaces/x"))],
  ["POST /api/chat/messages", async () => (await import("@/app/api/chat/messages/route")).POST(send("/api/chat/messages", "POST", { spaceId: "spaces/x", text: "hi" }))],
  ["GET /api/calendar/events", async () => (await import("@/app/api/calendar/events/route")).GET(get("/api/calendar/events"))],
  ["GET /api/people/search", async () => (await import("@/app/api/people/search/route")).GET(get("/api/people/search?q=ab"))],
  ["POST /api/issues", async () => (await import("@/app/api/issues/route")).POST(send("/api/issues", "POST", { project_id: "p", description: "x" }))],
  ["GET /api/plans", async () => (await import("@/app/api/plans/route")).GET(get("/api/plans"))],
  ["POST /api/plans", async () => (await import("@/app/api/plans/route")).POST(send("/api/plans", "POST", {}))],
  ["PUT /api/plans/[id]", async () => (await import("@/app/api/plans/[id]/route")).PUT(send("/api/plans/x", "PUT", {}), params())],
  ["DELETE /api/plans/[id]", async () => (await import("@/app/api/plans/[id]/route")).DELETE(send("/api/plans/x", "DELETE"), params())],
  ["POST /api/plans/[id]/join", async () => (await import("@/app/api/plans/[id]/join/route")).POST(send("/api/plans/x/join", "POST"), params())],
  ["POST /api/plans/[id]/leave", async () => (await import("@/app/api/plans/[id]/leave/route")).POST(send("/api/plans/x/leave", "POST"), params())],
  ["GET /api/tasks/me", async () => (await import("@/app/api/tasks/me/route")).GET()],
  ["GET /api/projects/next-code", async () => (await import("@/app/api/projects/next-code/route")).GET(get("/api/projects/next-code?type=M"))],
  ["GET /api/users", async () => (await import("@/app/api/users/route")).GET()],
];

// import route ครั้งแรก (googleapis) ช้าเมื่อรันพร้อมไฟล์อื่น
vi.setConfig({ testTimeout: 30_000 });

beforeEach(() => {
  h.touched.length = 0;
});

describe("denyInactive", () => {
  it("no session → 401, inactive → 403, active → null", async () => {
    expect(denyInactive(null)?.status).toBe(401);
    expect(denyInactive(pending)?.status).toBe(403);
    expect(denyInactive(noUserRow)?.status).toBe(403);
    expect(denyInactive({ ...pending, role_system: "member" })).toBeNull();
  });
});

describe("inactive accounts are refused before any data access", () => {
  it.each(calls)("%s → 403 (pending role)", async (_name, call) => {
    h.ctx.current = pending;
    const res = await call();
    expect(res.status).toBe(403);
    expect(h.touched).toEqual([]);
  });

  it.each(calls)("%s → 403 (no User row)", async (_name, call) => {
    h.ctx.current = noUserRow;
    const res = await call();
    expect(res.status).toBe(403);
    expect(h.touched).toEqual([]);
  });

  it.each(calls)("%s → 401 (no session)", async (_name, call) => {
    h.ctx.current = null;
    const res = await call();
    expect(res.status).toBe(401);
    expect(h.touched).toEqual([]);
  });
});

describe("canViewReports", () => {
  it("inactive accounts never see Reports (no DB lookup)", async () => {
    expect(await canViewReports(pending)).toBe(false);
    expect(await canViewReports(null)).toBe(false);
    expect(h.touched).toEqual([]);
  });
});
