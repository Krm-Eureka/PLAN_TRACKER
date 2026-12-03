import { describe, expect, it } from "vitest";
import { hasBlank, isBlank } from "@/utils/required";

describe("required fields", () => {
  it("treats empty, whitespace, null, undefined, empty arrays and NaN as blank", () => {
    for (const v of [null, undefined, "", "   ", [], Number.NaN]) expect(isBlank(v)).toBe(true);
  });
  it("keeps real values, including 0 and false", () => {
    for (const v of ["a", " a ", ["x"], 0, 5, false]) expect(isBlank(v)).toBe(false);
  });
  it("hasBlank is true when any value is blank", () => {
    expect(hasBlank("a", "b")).toBe(false);
    expect(hasBlank("a", " ")).toBe(true);
    expect(hasBlank()).toBe(false);
  });
});
