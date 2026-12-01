import { describe, expect, it } from "vitest";
import { changedFields } from "./logger";

describe("changedFields", () => {
  it("returns only fields that were sent and changed", () => {
    const before = { status: "To Do", due_date: "2026-12-01", task_name: "A" };
    const after = { status: "Done", due_date: "2026-12-01", task_name: undefined };
    expect(changedFields(before, after, ["status", "due_date", "task_name"])).toEqual({
      status: { from: "To Do", to: "Done" },
    });
  });
  it("treats missing as null", () => {
    expect(changedFields({}, { color: "#fff" }, ["color"])).toEqual({ color: { from: null, to: "#fff" } });
  });
});
