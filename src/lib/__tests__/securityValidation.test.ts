import { describe, expect, it } from "vitest";
import {
  calendarEventsQuery,
  chatSpaceCreatePayload,
  mailSendPayload,
  notificationReadPayload,
  planPayload,
} from "@/lib/validation";

describe("chatSpaceCreatePayload.targetUser", () => {
  it.each(["people/123456", "users/abc.DEF_1-2"])("accepts %s", (v) => {
    expect(chatSpaceCreatePayload.safeParse({ targetUser: v }).success).toBe(true);
  });

  it.each(["", "spaces/x", "users/", "users/a/b", "users/a?x=1", "users/a b", "../users/a", "users/a\nb"])(
    "rejects %j",
    (v) => {
      expect(chatSpaceCreatePayload.safeParse({ targetUser: v }).success).toBe(false);
    }
  );

  it("rejects a missing targetUser", () => {
    expect(chatSpaceCreatePayload.safeParse({}).success).toBe(false);
  });
});

describe("notificationReadPayload", () => {
  it("one notification or all", () => {
    expect(notificationReadPayload.safeParse({ notification_id: "n1" }).success).toBe(true);
    expect(notificationReadPayload.safeParse({ mark_all: true }).success).toBe(true);
  });

  it("rejects empty bodies and wrong types", () => {
    expect(notificationReadPayload.safeParse({}).success).toBe(false);
    expect(notificationReadPayload.safeParse({ mark_all: "yes" }).success).toBe(false);
    expect(notificationReadPayload.safeParse({ notification_id: { $ne: null } }).success).toBe(false);
    expect(notificationReadPayload.safeParse({ notification_id: "x".repeat(101) }).success).toBe(false);
  });
});

describe("calendarEventsQuery", () => {
  it("year 2000–2100, month 1–12 (both optional)", () => {
    expect(calendarEventsQuery.parse({ year: "2026", month: "12" })).toEqual({ year: 2026, month: 12 });
    expect(calendarEventsQuery.parse({})).toEqual({});
  });

  it.each([
    { year: "1999" },
    { year: "2101" },
    { year: "abc" },
    { month: "0" },
    { month: "13" },
    { month: "1.5" },
  ])("rejects %j", (q) => {
    expect(calendarEventsQuery.safeParse(q).success).toBe(false);
  });
});

describe("planPayload.duration_days", () => {
  it("whole days 1–365, stored as text", () => {
    expect(planPayload.parse({ duration_days: 3 }).duration_days).toBe("3");
    expect(planPayload.parse({ duration_days: "365" }).duration_days).toBe("365");
    expect(planPayload.parse({}).duration_days).toBeUndefined();
  });

  it.each([0, -1, 366, 1.5, "abc", "1e9"])("rejects %j", (v) => {
    expect(planPayload.safeParse({ duration_days: v }).success).toBe(false);
  });
});

describe("mailSendPayload", () => {
  const ok = { to: "a@co.th", subject: "Weekly", htmlBody: "<p>x</p>" };

  it("accepts a normal email, with or without attachment fields", () => {
    expect(mailSendPayload.safeParse(ok).success).toBe(true);
    expect(mailSendPayload.safeParse({ ...ok, pdfBase64: "JVBERi0=", pdfFilename: "r.pdf" }).success).toBe(true);
    expect(mailSendPayload.safeParse({ ...ok, cc: null, pdfBase64: null }).success).toBe(true);
  });

  it("rejects header injection and missing fields", () => {
    expect(mailSendPayload.safeParse({ ...ok, subject: "Hi\r\nBcc: x@evil.com" }).success).toBe(false);
    expect(mailSendPayload.safeParse({ ...ok, cc: "b@co.th\nBcc: x@evil.com" }).success).toBe(false);
    expect(mailSendPayload.safeParse({ ...ok, to: "" }).success).toBe(false);
    expect(mailSendPayload.safeParse({ ...ok, htmlBody: "" }).success).toBe(false);
    expect(mailSendPayload.safeParse({ ...ok, subject: 123 }).success).toBe(false);
  });
});
