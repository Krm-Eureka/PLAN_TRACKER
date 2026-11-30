import { describe, expect, it } from "vitest";
import { projectCodeKey } from "./projectCode";

describe("projectCodeKey", () => {
  it("matches typed variants of the same code", () => {
    const k = projectCodeKey("26LA004");
    expect(projectCodeKey("26La0000004")).toBe(k);
    expect(projectCodeKey("26la004")).toBe(k);
    expect(projectCodeKey(" 26 LA 4 ")).toBe(k);
  });
  it("handles the dash after the year and sub-numbers", () => {
    expect(projectCodeKey("26-J001")).toBe(projectCodeKey("26J001"));
    expect(projectCodeKey("25M00025-2")).toBe("25M25-2");
    expect(projectCodeKey("26M030-1")).not.toBe(projectCodeKey("26M030"));
  });
});
