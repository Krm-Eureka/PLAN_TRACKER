import { describe, expect, it } from "vitest";
import {
  buildProjectCode,
  parseProjectCode,
  normalizeNewProjectCode,
  nextProjectNumber,
  knownProjectTypes,
} from "@/utils/projectCode";

describe("project code", () => {
  it("builds year + type + 3-digit number", () => {
    expect(buildProjectCode("26", "M", 30)).toBe("26M030");
    expect(buildProjectCode("26", "m", "00030")).toBe("26M030");
    expect(buildProjectCode("26", "LA", "4")).toBe("26LA004");
    expect(buildProjectCode("26", "IN", 1234)).toBe("26IN1234");
  });

  it("rejects bad parts", () => {
    expect(buildProjectCode("2026", "M", 1)).toBeNull();
    expect(buildProjectCode("26", "M1", 1)).toBeNull();
    expect(buildProjectCode("26", "", 1)).toBeNull();
    expect(buildProjectCode("26", "M", 0)).toBeNull();
    expect(buildProjectCode("26", "M", "abc")).toBeNull();
  });

  it("parses and normalizes loose input", () => {
    expect(parseProjectCode("26LA004")).toEqual({ year: "26", type: "LA", no: 4, sub: "" });
    expect(normalizeNewProjectCode("26 m 30")).toBe("26M030");
    expect(normalizeNewProjectCode("26-M-00030")).toBe("26M030");
    expect(normalizeNewProjectCode("PRJ-001")).toBeNull();
    expect(normalizeNewProjectCode("NONE")).toBeNull();
  });

  it("finds the next number per year and type", () => {
    const codes = ["26M018", "26M030", "26LA004", "25M099", "NONE"];
    expect(nextProjectNumber(codes, "26", "M")).toBe(31);
    expect(nextProjectNumber(codes, "26", "la")).toBe(5);
    expect(nextProjectNumber(codes, "26", "S")).toBe(1);
    expect(knownProjectTypes(codes)).toEqual(["M", "LA"]);
  });
});

describe("project code sub-number", () => {
  it("adds an optional -sub after the main code", () => {
    expect(buildProjectCode("26", "M", 30, "1")).toBe("26M030-1");
    expect(buildProjectCode("26", "M", 30, "01.02")).toBe("26M030-1.2");
    expect(buildProjectCode("26", "M", 30, "")).toBe("26M030");
    expect(buildProjectCode("26", "M", 30, "A1")).toBeNull();
  });

  it("parses sheet-style codes into the app format", () => {
    expect(normalizeNewProjectCode("26-M004-1")).toBe("26M004-1");
    expect(normalizeNewProjectCode("26-M014-1.2")).toBe("26M014-1.2");
    expect(normalizeNewProjectCode("26-LA005-6")).toBe("26LA005-6");
    expect(normalizeNewProjectCode("26-J001-2+10+11")).toBeNull();
  });

  it("ignores sub-numbers when finding the next number", () => {
    expect(nextProjectNumber(["26M030-1", "26M030-2", "26M029"], "26", "M")).toBe(31);
  });
});
