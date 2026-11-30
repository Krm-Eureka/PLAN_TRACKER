import { describe, expect, it } from "vitest";
import { bangkokToday, parseLineCommand } from "./lineCommands";

describe("parseLineCommand", () => {
  it("reads project and issue lookups", () => {
    expect(parseLineCommand("โปรเจกต์ 26LA004")).toEqual({ kind: "project", code: "26LA004" });
    expect(parseLineCommand("iss-261130-afbd")).toEqual({ kind: "issue", code: "ISS-261130-AFBD" });
    expect(parseLineCommand("สถานะ ISS-261130-AFBD")).toEqual({ kind: "issue", code: "ISS-261130-AFBD" });
  });
  it("reads task, plan and cancel commands", () => {
    expect(parseLineCommand("งานวันนี้")).toEqual({ kind: "tasks", when: "today" });
    expect(parseLineCommand("งานเลยกำหนด")).toEqual({ kind: "tasks", when: "overdue" });
    expect(parseLineCommand("แผนพรุ่งนี้")).toEqual({ kind: "plans", offset: 1 });
    expect(parseLineCommand("ยกเลิก ISS-261130-AFBD")).toEqual({ kind: "cancelIssue", code: "ISS-261130-AFBD" });
  });
  it("reads progress updates with optional task number", () => {
    expect(parseLineCommand("อัปเดต 26LA004 50%")).toEqual({ kind: "progress", code: "26LA004", index: null, percent: 50 });
    expect(parseLineCommand("อัพเดท 26LA004 2 80")).toEqual({ kind: "progress", code: "26LA004", index: 2, percent: 80 });
    expect(parseLineCommand("อัปเดต 26LA004 150%")).toBeNull();
  });
  it("ignores ordinary issue text", () => {
    expect(parseLineCommand("26LA004 มอเตอร์ดัง")).toBeNull();
    expect(parseLineCommand("ยกเลิก")).toBeNull();
  });
});

describe("bangkokToday", () => {
  it("uses Thai time", () => {
    expect(bangkokToday(new Date("2026-11-30T18:30:00Z"))).toBe("2026-12-01");
  });
});
