import { describe, expect, it } from "vitest";
import { apiDate, serializeIssue, serializeProject, serializeTask } from "@/lib/serialize";

describe("response serializers", () => {
  it("dates become YYYY-MM-DD; unknown text is kept", () => {
    expect(apiDate("2026-11-30")).toBe("2026-11-30");
    expect(apiDate("")).toBe("");
    expect(apiDate(null)).toBe("");
  });

  it("tasks get assignee_ids and a numeric percent", () => {
    const t = serializeTask({ id: "t", assignee_id: "u1, u2,u1", percent_complete: "40", created_at: new Date("2026-11-30T01:00:00Z") });
    expect(t.assignee_ids).toEqual(["u1", "u2"]);
    expect(t.assignee_id).toBe("u1, u2,u1");
    expect(t.percent).toBe(40);
    expect(t.created_at).toBe("2026-11-30T01:00:00.000Z");
  });

  it("projects expose manager_ids / department_codes from the new tables or legacy fields", () => {
    expect(serializeProject({ manager_id: "m1", department: "IT, AS" })).toMatchObject({ manager_ids: ["m1"], department_codes: ["IT", "AS"] });
    expect(
      serializeProject({ manager_id: "m1", managers: [{ user_id: "m1" }, { user_id: "m2" }], departments: [{ department_id: "QA" }] })
    ).toMatchObject({ manager_ids: ["m1", "m2"], department_codes: ["QA"] });
  });

  it("issue timestamps are ISO or null", () => {
    expect(serializeIssue({ resolved_at: null, created_at: new Date(0) })).toMatchObject({ resolved_at: null, created_at: "1970-01-01T00:00:00.000Z" });
  });
});
