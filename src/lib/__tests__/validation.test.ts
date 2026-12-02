import { describe, expect, it } from "vitest";
import { issueCreatePayload, reschedulePayload, taskPayload, userProfilePayload, zDate, zIdList } from "@/lib/validation";
import { MAX_ISSUE_DESCRIPTION_LENGTH } from "@/constants/issues";

describe("validation helpers", () => {
  it("normalizes dates to YYYY-MM-DD", () => {
    expect(zDate.parse("2026-11-30")).toBe("2026-11-30");
    expect(zDate.parse("")).toBe("");
    expect(zDate.safeParse("not a date").success).toBe(false);
  });

  it("normalizes id lists from strings or arrays", () => {
    expect(zIdList.parse("a, b,,a")).toEqual(["a", "b"]);
    expect(zIdList.parse(["x", " y "])).toEqual(["x", "y"]);
  });

  it("task payload normalizes status and percent", () => {
    const r = taskPayload.parse({ task_name: " A ", status: "done", percent_complete: "50" });
    expect(r).toMatchObject({ task_name: "A", status: "Done", percent_complete: "50" });
    expect(taskPayload.safeParse({ percent_complete: 150 }).success).toBe(false);
  });

  it("issue payload requires a description and a known severity", () => {
    expect(issueCreatePayload.safeParse({ project_id: "p", description: "" }).success).toBe(false);
    expect(issueCreatePayload.safeParse({ project_id: "p", description: "x", severity: "boom" }).success).toBe(false);
  });
});

describe("phase 3 schemas", () => {
  it("issue description limit matches the LINE/service limit", () => {
    const long = "x".repeat(MAX_ISSUE_DESCRIPTION_LENGTH);
    expect(issueCreatePayload.safeParse({ project_id: "p1", description: long }).success).toBe(true);
    expect(issueCreatePayload.safeParse({ project_id: "p1", description: long + "x" }).success).toBe(false);
  });

  it("reschedule requires a sane whole-number shift or a real end date", () => {
    expect(reschedulePayload.safeParse({ project_id: "p1", mode: "shift_days", shift_days: "7" }).success).toBe(true);
    expect(reschedulePayload.safeParse({ project_id: "p1", mode: "shift_days", shift_days: "abc" }).success).toBe(false);
    expect(reschedulePayload.safeParse({ project_id: "p1", mode: "shift_days", shift_days: 99999 }).success).toBe(false);
    expect(reschedulePayload.safeParse({ project_id: "p1", mode: "shift_days", shift_days: 1.5 }).success).toBe(false);
    expect(reschedulePayload.safeParse({ project_id: "p1", mode: "shift_days" }).success).toBe(false);
    expect(reschedulePayload.safeParse({ project_id: "p1", mode: "set_end_date", new_end_date: "garbage" }).success).toBe(false);
    expect(reschedulePayload.safeParse({ project_id: "p1", mode: "set_end_date", new_end_date: "2027-01-31" }).success).toBe(true);
    expect(reschedulePayload.safeParse({ project_id: "p1", mode: "on_hold" }).success).toBe(true);
    expect(reschedulePayload.safeParse({ project_id: "p1", mode: "delete_all" }).success).toBe(false);
  });

  it("profile update keeps existing values working and rejects odd ones", () => {
    expect(userProfilePayload.safeParse({ name_en: "Somchai", telephone: "081-234-5678 ต่อ 12", color: "#1a2b3c" }).success).toBe(true);
    expect(userProfilePayload.safeParse({ color: "blue" }).success).toBe(true);
    expect(userProfilePayload.safeParse({ color: null, telephone: null }).success).toBe(true);
    expect(userProfilePayload.safeParse({ color: "red;background:url(x)" }).success).toBe(false);
    expect(userProfilePayload.safeParse({ name_en: "x".repeat(151) }).success).toBe(false);
    // ฟิลด์อื่น (role_system ฯลฯ) ถูกตัดทิ้ง ไม่ถึง DB
    const r = userProfilePayload.safeParse({ name_en: "A", role_system: "admin", email: "x@y" });
    expect(r.success && Object.keys(r.data)).toEqual(["name_en"]);
  });
});
