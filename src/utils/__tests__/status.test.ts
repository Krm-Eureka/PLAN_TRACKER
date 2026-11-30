import { describe, expect, it } from "vitest";
import { normalizeTaskStatus } from "@/constants/status";
import { deriveProjectStatus } from "@/utils/status";

describe("normalizeTaskStatus", () => {
  it.each([
    ["Hold", "On Hold"],
    ["On Hold", "On Hold"],
    ["in progress", "In Progress"],
    ["Done", "Done"],
    ["completed", "Done"],
    ["Cancelled", "Cancel"],
    ["Review", "Review"],
    ["To Do", "To Do"],
  ])("%s → %s", (input, expected) => {
    expect(normalizeTaskStatus(input)).toBe(expected);
  });

  it("rejects unknown or empty values", () => {
    expect(normalizeTaskStatus("")).toBeNull();
    expect(normalizeTaskStatus("banana")).toBeNull();
  });
});

describe("deriveProjectStatus", () => {
  it("marks Done at 100% even if the stored status says In Progress", () => {
    expect(deriveProjectStatus("In Progress", 100, true)).toBe("Done");
  });
  it("moves Done back to In Progress when progress drops", () => {
    expect(deriveProjectStatus("Done", 60, true)).toBe("In Progress");
    expect(deriveProjectStatus("Done", 0, true)).toBe("In Progress");
  });
  it("keeps manual On Hold / Cancelled", () => {
    expect(deriveProjectStatus("On Hold", 100, true)).toBe("On Hold");
    expect(deriveProjectStatus("Cancelled", 100, true)).toBe("Cancelled");
  });
  it("keeps the stored status when there are no tasks or nothing started", () => {
    expect(deriveProjectStatus("Done", 0, false)).toBe("Done");
    expect(deriveProjectStatus("Planning", 0, true)).toBe("Planning");
  });
});
