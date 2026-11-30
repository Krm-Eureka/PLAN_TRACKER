import { describe, expect, it } from "vitest";
import { classifyRows, parseCsv, parseSummarySheet } from "@/utils/sheetImport";

// โครงเดียวกับชีตจริง: แถวหัวเรื่อง, แถวหัวคอลัมน์, แถวหัวกลุ่ม, แถวโปรเจกต์, แถวคำนวณท้ายชีต
const csv = [
  "-,,Project planning 2026,,,,,,,,,,",
  "Project No.,Status,Project Name,Customer,คอลัมน์ 5,Status for following PC Update,Update By Team,Rank,Resp.,1,2,3,4",
  "25A,,New project 2025,,,,,A,,,,,",
  '26-LA004,DE,ASRS for Gravure Printing Cylinders,CPPC,,"Confirm plan, KUKA",,A,,,DD,PO,',
  "25-M0041-1 Bom 110,DE,Base plate assembly machine,TOTO,,Confirm plan,,A,PANG,MP,,,",
  "26J00001-1,IN,STN 25,APPL,,confirmed plan,,C,,,,,",
  "26-J001-1,DE,Jig DT RCL STN 175,Valeo Seymour,,Confirm plan,,A,yard,,,,",
  "26-J003-1,9,DE,Station & Tooling,Valeo,,,,A,,,,",
  "Project F (FEEDER),,,,,,,A,,,,,",
  ",,Budget,2.5 Mb,,,,,,,,,",
].join("\n");

describe("parseCsv", () => {
  it("handles quotes and commas inside cells", () => {
    expect(parseCsv('a,"b, c",d\n')[0]).toEqual(["a", "b, c", "d"]);
  });
});

describe("parseSummarySheet", () => {
  const rows = parseSummarySheet(csv, "2025-01-01");

  it("keeps only project rows", () => {
    expect(rows.map((r) => r.rawCode)).toEqual(["26-LA004", "25-M0041-1", "26J00001-1", "26-J001-1", "26-J003-1"]);
  });

  it("normalizes codes and moves extra code text into the name", () => {
    expect(rows[0]).toMatchObject({ code: "26LA004", name: "ASRS for Gravure Printing Cylinders", customer: "CPPC" });
    expect(rows[1]).toMatchObject({ code: "25M041-1", name: "Base plate assembly machine (Bom 110)" });
    expect(rows[2].code).toBe("26J001-1");
  });

  it("derives start/end from the daily timeline", () => {
    expect(rows[0]).toMatchObject({ start: "2025-01-02", end: "2025-01-03" });
    expect(rows[1]).toMatchObject({ start: "2025-01-01", end: "2025-01-01" });
    expect(rows[3]).toMatchObject({ start: null, end: null });
  });
});

describe("classifyRows", () => {
  it("flags duplicates, invalid codes and existing projects", () => {
    const g = classifyRows(
      [{ code: "26J001-1" }, { code: "26J001-1" }, { code: null }, { code: "26LA004" }, { code: "26M030" }],
      ["26LA004"]
    );
    expect(g).toEqual(["duplicate", "duplicate", "invalid", "exists", "ready"]);
  });

  it("a skipped row no longer counts as a duplicate", () => {
    expect(classifyRows([{ code: "26J001-1" }, { code: "26J001-1", skip: true }], [])).toEqual(["ready", "ready"]);
  });
});
