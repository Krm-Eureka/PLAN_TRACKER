import { describe, expect, it } from "vitest";
import { LIMIT_BY_KEY, LIMIT_DEFS, QUOTAS, QUOTA_HARD_MAX, RATE_LIMITS } from "@/constants/limits";
import { defaultOf, effectiveLimit, formatWindow, limitInputProblem, retryAfterSec, windowStart } from "@/utils/limits";

const mail = RATE_LIMITS.mail_send;
const tpl = QUOTAS.template_tasks;

describe("limits registry", () => {
  it("has unique keys, sane ranges and defaults inside them", () => {
    expect(new Set(LIMIT_DEFS.map((d) => d.key)).size).toBe(LIMIT_DEFS.length);
    expect(LIMIT_BY_KEY.size).toBe(LIMIT_DEFS.length);
    for (const d of LIMIT_DEFS) {
      expect(d.min).toBeLessThanOrEqual(d.default);
      expect(d.default).toBeLessThanOrEqual(d.max);
      if (d.kind === "rate") {
        expect(d.window.min).toBeLessThanOrEqual(d.window.default);
        expect(d.window.default).toBeLessThanOrEqual(d.window.max);
        expect(d.window.max).toBeLessThanOrEqual(86_400); // ตรงกับ CHECK ใน DB และ cron ลบตัวนับเก่ากว่า 1 วัน
      }
    }
  });
  it("keeps the approved defaults", () => {
    expect(defaultOf(mail)).toEqual({ value: 20, window_sec: 3600 });
    expect(defaultOf(RATE_LIMITS.line_webhook)).toEqual({ value: 60, window_sec: 60 });
    expect(defaultOf(QUOTAS.line_contact_daily)).toEqual({ value: 3, window_sec: null });
    expect(defaultOf(tpl)).toEqual({ value: 400, window_sec: null });
    expect(tpl.min).toBe(10);
    expect(QUOTA_HARD_MAX.template_tasks).toBe(1000);
  });
});

describe("effectiveLimit", () => {
  it("uses the override, else the default, and clamps stale overrides into range", () => {
    expect(effectiveLimit(mail, undefined)).toEqual({ value: 20, window_sec: 3600 });
    expect(effectiveLimit(mail, { value: 5, window_sec: 600 })).toEqual({ value: 5, window_sec: 600 });
    expect(effectiveLimit(mail, { value: 9999, window_sec: 1 })).toEqual({ value: mail.max, window_sec: mail.window.min });
    expect(effectiveLimit(mail, { value: 5, window_sec: null })).toEqual({ value: 5, window_sec: 3600 });
    expect(effectiveLimit(tpl, { value: 1, window_sec: 60 })).toEqual({ value: 10, window_sec: null });
  });
});

describe("limitInputProblem", () => {
  it("accepts values in range and rejects the rest with a readable message", () => {
    expect(limitInputProblem(mail, 10, 600)).toBeNull();
    expect(limitInputProblem(mail, 10, undefined)).toBeNull();
    expect(limitInputProblem(mail, 0, 600)).toMatch(/1–500/);
    expect(limitInputProblem(mail, 1.5, 600)).toMatch(/whole number/);
    expect(limitInputProblem(mail, 10, 30)).toMatch(/period must be 1 min–24 h/);
    expect(limitInputProblem(tpl, 9, null)).toMatch(/10–1000/);
    expect(limitInputProblem(tpl, 50, null)).toBeNull();
    expect(limitInputProblem(tpl, 50, 60)).toMatch(/no time period/);
  });
});

describe("fixed window helpers", () => {
  it("aligns window starts and computes Retry-After", () => {
    const t = Date.UTC(2026, 11, 7, 10, 7, 30);
    expect(windowStart(t, 600)).toBe(Date.UTC(2026, 11, 7, 10, 0, 0));
    expect(retryAfterSec(t, 600)).toBe(150);
    expect(retryAfterSec(Date.UTC(2026, 11, 7, 10, 9, 59, 999), 600)).toBe(1);
  });
  it("formats periods", () => {
    expect(formatWindow(60)).toBe("1 min");
    expect(formatWindow(5400)).toBe("90 min");
    expect(formatWindow(3600)).toBe("1 h");
    expect(formatWindow(86400)).toBe("24 h");
    expect(formatWindow(90)).toBe("90 s");
  });
});
