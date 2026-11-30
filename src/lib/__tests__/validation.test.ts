import { describe, expect, it } from "vitest";
import { issueCreatePayload, taskPayload, zDate, zIdList } from "@/lib/validation";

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
