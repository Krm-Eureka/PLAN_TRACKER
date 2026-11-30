import { describe, expect, it } from "vitest";
import { formatDateTime } from "./date";

describe("formatDateTime", () => {
  it("uses Gregorian year and Bangkok time", () => {
    expect(formatDateTime("2026-11-27T07:05:09Z")).toBe("27/11/2026 14:05");
    expect(formatDateTime("2026-11-27T07:05:09Z", { seconds: true })).toBe("27/11/2026 14:05:09");
    expect(formatDateTime("2026-11-27T17:30:00Z", { timeOnly: true })).toBe("00:30");
  });
  it("returns empty for bad input", () => {
    expect(formatDateTime(null)).toBe("");
    expect(formatDateTime("nope")).toBe("");
  });
});
