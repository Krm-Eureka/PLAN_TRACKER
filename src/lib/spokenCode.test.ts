import { describe, expect, it } from "vitest";
import { matchSpokenProjectCode } from "./spokenCode";

const projects = [
  { id: "1", project_code: "26M004" },
  { id: "2", project_code: "26LA004" },
  { id: "3", project_code: "24M00027" },
];

describe("matchSpokenProjectCode", () => {
  it("reads Thai digit words and letter names", () => {
    expect(matchSpokenProjectCode(projects, "สองหกเอ็ม 004 เคประบบ")).toEqual({ project: projects[0], description: "เคประบบ" });
    expect(matchSpokenProjectCode(projects, "สองหก แอลเอ ศูนย์ศูนย์สี่ มอเตอร์ดัง")).toEqual({ project: projects[1], description: "มอเตอร์ดัง" });
  });
  it("works with typed codes and variants", () => {
    expect(matchSpokenProjectCode(projects, "24M27 - test")).toEqual({ project: projects[2], description: "test" });
    expect(matchSpokenProjectCode(projects, "26m004")).toEqual({ project: projects[0], description: "" });
  });
  it("returns null when no project code is at the start", () => {
    expect(matchSpokenProjectCode(projects, "เครื่องเสีย 26M004")).toBeNull();
  });
});
