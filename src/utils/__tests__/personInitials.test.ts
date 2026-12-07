import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { personInitials } from "@/utils/personName";

describe("personInitials", () => {
  it("takes the first letters of the first and last word", () => {
    expect(personInitials("Somchai Jaidee")).toBe("SJ");
    expect(personInitials("  anna   maria  lee ")).toBe("AL");
  });
  it("uses the first two letters of a single word, and ? when empty", () => {
    expect(personInitials("Witsarut")).toBe("WI");
    expect(personInitials("")).toBe("?");
    expect(personInitials(null)).toBe("?");
  });
});

// ผังบุคลากรเป็นข้อมูลแสดงผลเท่านั้น — ห้ามใช้ระดับ/หัวหน้าในการตัดสินสิทธิ์
describe("org people fields never drive access", () => {
  it.each(["src/lib/permissions.ts", "src/lib/projectAccessCore.ts", "src/lib/roles.ts", "src/lib/planAccess.ts", "src/lib/taskEditRules.ts"])("%s", (file) => {
    const src = readFileSync(file, "utf8");
    expect(src).not.toMatch(/org_rank|supervisor_id|subordinates/);
  });
});
