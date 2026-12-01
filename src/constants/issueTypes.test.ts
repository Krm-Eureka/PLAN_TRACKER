import { describe, expect, it } from "vitest";
import { issueTypeLabel, normalizeIssueType } from "./issueTypes";
import { issueCreatePayload, issueUpdatePayload } from "@/lib/validation";

describe("issue types", () => {
  it("normalizes known keys only", () => {
    expect(normalizeIssueType("Mechanical")).toBe("mechanical");
    expect(normalizeIssueType("x")).toBeNull();
    expect(issueTypeLabel("part")).toBe("Part / Material");
  });
});

describe("issue payloads", () => {
  it("accepts the new fields", () => {
    const r = issueCreatePayload.safeParse({ project_id: "p", description: "d", issue_type: "electrical", estimated_delay_days: "3" });
    expect(r.success && r.data.estimated_delay_days).toBe(3);
  });
  it("allows detail-only updates and rejects bad values", () => {
    expect(issueUpdatePayload.safeParse({ issue_type: "program" }).success).toBe(true);
    expect(issueUpdatePayload.safeParse({ estimated_delay_days: -1 }).success).toBe(false);
    expect(issueUpdatePayload.safeParse({}).success).toBe(false);
  });
});
