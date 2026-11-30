import { describe, expect, it } from "vitest";
import { describePhaseTag, parsePhaseTag, phaseTagsOf, sanitizePhaseTags } from "./phaseTags";

describe("parsePhaseTag", () => {
  it("splits code and round", () => {
    expect(parsePhaseTag("mp2")).toMatchObject({ tag: "MP2", code: "MP", suffix: "2" });
    expect(parsePhaseTag("DD")).toMatchObject({ tag: "DD", code: "DD", suffix: "" });
  });
  it("prefers the longest code (A1 before A + 1)", () => {
    expect(parsePhaseTag("A11")).toMatchObject({ code: "A1", suffix: "1" });
    expect(parsePhaseTag("A0")).toMatchObject({ code: "A0", suffix: "" });
  });
  it("reads V as an invoice percent", () => {
    expect(parsePhaseTag("V30")).toMatchObject({ code: "V", suffix: "30" });
    expect(parsePhaseTag("V150")).toBeNull();
  });
  it("rejects unknown codes", () => {
    expect(parsePhaseTag("ZZ")).toBeNull();
    expect(parsePhaseTag("MP123")).toBeNull();
    expect(parsePhaseTag("")).toBeNull();
  });
});

describe("describePhaseTag", () => {
  it("explains rounds and percents", () => {
    expect(describePhaseTag("MP2")?.title).toBe("MP2 · Made parts received (+QC) — round 2");
    expect(describePhaseTag("V30")?.title).toBe("V30 · Invoice billing 30%");
    expect(describePhaseTag("DD")?.group).toBe("design");
  });
});

describe("sanitizePhaseTags / phaseTagsOf", () => {
  it("dedupes, drops unknown, accepts csv", () => {
    expect(sanitizePhaseTags("dd, pr po,DD, zz")).toEqual(["DD", "PR", "PO"]);
  });
  it("caps at 10", () => {
    expect(sanitizePhaseTags(["KC", "KO", "SC", "AC", "SA", "AA", "DD", "PR", "PO", "PS", "PL"])).toHaveLength(10);
  });
  it("reads legacy template tasks", () => {
    expect(phaseTagsOf({ phase: "KC" })).toEqual(["KC"]);
    expect(phaseTagsOf({ phase_tags: ["MP2", "x"] })).toEqual(["MP2"]);
    expect(phaseTagsOf(null)).toEqual([]);
  });
});

import { sanitizeCustomData } from "./taskTypes";

describe("sanitizeCustomData with tags", () => {
  it("keeps known tags and migrates the legacy phase field", () => {
    expect(sanitizeCustomData({ phase_tags: ["dd", "zz"], foo: 1 })).toEqual({ phase_tags: ["DD"], foo: 1 });
    expect(sanitizeCustomData({ phase: "KC" })).toEqual({ phase_tags: ["KC"] });
    expect(sanitizeCustomData({ phase_tags: [] })).toEqual({});
  });
});
