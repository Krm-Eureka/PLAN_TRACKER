import { describe, expect, it } from "vitest";
import {
  buildDigest,
  digestHasContent,
  formatDuration,
  renderDigestEmail,
  renderDigestLineText,
  thaiDay,
  type DigestIssue,
} from "@/lib/issueDigest";

// 2026-11-30 19:00 เวลาไทย = 12:00 UTC
const now = new Date("2026-11-30T12:00:00Z");
const base: Omit<DigestIssue, "id" | "issue_code" | "created_at" | "status"> = {
  project_id: "p1",
  project_code: "26LA004",
  project_name: "ASRS",
  reporter_name: "สมชาย",
  description: "มอเตอร์แกน X เสียงดัง",
  severity: "normal",
  acknowledged_at: null,
  resolved_at: null,
  resolution_note: null,
};
const issues: DigestIssue[] = [
  // แจ้งวันนี้ 08:30 ไทย (01:30 UTC) ยังเปิดอยู่
  { ...base, id: "a", issue_code: "ISS-A", created_at: new Date("2026-11-30T01:30:00Z"), status: "Open" },
  // แจ้งเมื่อวาน แก้วันนี้
  {
    ...base,
    id: "b",
    issue_code: "ISS-B",
    created_at: new Date("2026-11-29T03:00:00Z"),
    status: "Resolved",
    resolved_at: new Date("2026-11-30T05:00:00Z"),
    resolution_note: "เปลี่ยนลูกปืน",
  },
  // ค้าง 5 วัน เครื่องหยุด
  { ...base, id: "c", issue_code: "ISS-C", severity: "stop", created_at: new Date("2026-11-25T02:00:00Z"), status: "In Progress" },
  // ปิดไปแล้วเมื่อวาน (ไม่อยู่ในสรุปวันนี้)
  {
    ...base,
    id: "d",
    issue_code: "ISS-D",
    created_at: new Date("2026-11-20T02:00:00Z"),
    status: "Closed",
    resolved_at: new Date("2026-11-29T02:00:00Z"),
  },
];

describe("buildDigest", () => {
  it("uses Thai calendar days", () => {
    expect(thaiDay(new Date("2026-11-30T18:00:00Z"))).toBe("2026-12-01");
    expect(thaiDay(now)).toBe("2026-11-30");
  });

  it("splits new today, resolved today and still open", () => {
    const d = buildDigest(issues, now);
    expect(d.newToday.map((i) => i.id)).toEqual(["a"]);
    expect(d.resolvedToday.map((i) => i.id)).toEqual(["b"]);
    expect(d.open.map((i) => i.id)).toEqual(["c", "a"]); // เครื่องหยุดก่อน
    expect(d.counts).toEqual({ newToday: 1, resolvedToday: 1, open: 2, overdue: 1 });
    expect(digestHasContent(d)).toBe(true);
  });

  it("has nothing to send on a quiet day", () => {
    expect(digestHasContent(buildDigest([issues[3]], now))).toBe(false);
  });
});

describe("renderers", () => {
  const d = buildDigest(issues, now);

  it("LINE text is one short overview with the oldest open items", () => {
    const t = renderDigestLineText(d, "https://app.example/");
    expect(t).toContain("แจ้งใหม่ 1 · แก้แล้ว 1 · ค้าง 2");
    expect(t).toContain("[เครื่องหยุด] 26LA004");
    expect(t).toContain("https://app.example/issues");
    expect(t.length).toBeLessThanOrEqual(1800);
  });

  it("email lists times, durations and escapes user text", () => {
    const evil = { ...issues[0], description: "<script>x</script>" };
    const { subject, html } = renderDigestEmail(buildDigest([evil, issues[1]], now), "https://app.example", "หัวหน้า");
    expect(subject).toContain("30/11/2026");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).toContain("08:30");
    expect(html).toContain("เปลี่ยนลูกปืน");
  });

  it("formats durations", () => {
    expect(formatDuration(new Date(0), new Date(45 * 60000))).toBe("45 นาที");
    expect(formatDuration(new Date(0), new Date(3 * 3600000))).toBe("3 ชม.");
    expect(formatDuration(new Date(0), new Date(26 * 3600000))).toBe("1.1 วัน");
  });
});
