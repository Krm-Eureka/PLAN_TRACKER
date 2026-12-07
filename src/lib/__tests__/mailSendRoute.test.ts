import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  send: vi.fn(async () => ({ id: "m1" })),
}));

vi.mock("@/lib/googleMail", () => ({ sendCleanReply: h.send }));
vi.mock("@/lib/rateLimitGuard", () => ({ enforceRateLimit: vi.fn(async () => null) }));
vi.mock("@/lib/limitService", () => ({ getQuota: vi.fn(async () => 20) }));
vi.mock("@/app/api/auth/[...nextauth]/route", () => ({ authOptions: {} }));
vi.mock("@/lib/permissions", () => ({
  getSessionContext: vi.fn(async () => ({
    id: "u-me",
    token: "g-token",
    email: "me@co.th",
    department: "IT",
    role_system: "member",
    isAdmin: false,
  })),
  isActiveContext: (c: { id?: string; role_system?: string } | null) => !!c?.id && c.role_system !== "pending",
  canViewAuditTrail: vi.fn(),
  getRolePermissions: vi.fn(),
}));

import { POST } from "@/app/api/mail/send/route";

const PDF_B64 = Buffer.from("%PDF-1.7\nhello").toString("base64");
const post = (body: unknown) =>
  POST(
    new NextRequest("http://localhost/api/mail/send", {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
      headers: { "content-type": "application/json" },
    })
  );
const base = { to: "a@co.th", subject: "อัปเดตงาน", htmlBody: "<p>x</p>" };

beforeEach(() => h.send.mockClear());

describe("POST /api/mail/send", () => {
  it("sends a plain email", async () => {
    const res = await post(base);
    expect(res.status).toBe(200);
    expect(h.send).toHaveBeenCalledWith(
      "g-token",
      expect.objectContaining({ to: "a@co.th", subject: "อัปเดตงาน", pdfBase64: undefined, pdfFilename: undefined })
    );
  });

  it("rejects a malformed body with 400 (Zod)", async () => {
    expect((await post("{not json")).status).toBe(400);
    expect((await post({ ...base, subject: "" })).status).toBe(400);
    expect((await post({ ...base, subject: "x\r\nBcc: evil@x.com" })).status).toBe(400);
    expect(h.send).not.toHaveBeenCalled();
  });

  it("rejects an attachment that is not a PDF", async () => {
    const res = await post({ ...base, pdfBase64: Buffer.from("<html/>").toString("base64"), pdfFilename: "r.pdf" });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ message: "Invalid PDF attachment" });
    expect(h.send).not.toHaveBeenCalled();
  });

  it("sanitizes the filename and strips the data URI prefix", async () => {
    const res = await post({ ...base, pdfBase64: `data:application/pdf;base64,${PDF_B64}`, pdfFilename: '../../x";y.pdf' });
    expect(res.status).toBe(200);
    expect(h.send).toHaveBeenCalledWith("g-token", expect.objectContaining({ pdfBase64: PDF_B64, pdfFilename: "xy.pdf" }));
  });

  it("falls back to report.pdf when the filename is missing", async () => {
    await post({ ...base, pdfBase64: PDF_B64 });
    expect(h.send).toHaveBeenCalledWith("g-token", expect.objectContaining({ pdfFilename: "report.pdf" }));
  });
});
