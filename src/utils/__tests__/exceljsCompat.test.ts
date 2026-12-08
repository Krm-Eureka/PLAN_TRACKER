import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import ExcelJS from "exceljs";

// โหลด unzipper ตัวที่ exceljs ใช้จริง (ไม่ใช่ dependency ตรงของแอป)
const fromExceljs = createRequire(require.resolve("exceljs"));
type ZipEntry = { path: string; buffer: () => Promise<Buffer> };
const unzipper = fromExceljs("unzipper") as { Open: { buffer: (b: Buffer) => Promise<{ files: ZipEntry[] }> } };

/**
 * exceljs 4.4.0 ใช้ unzipper ตอนอ่านไฟล์แบบ stream — package.json override เป็น unzipper ^0.12.5
 * (advisory GHSA-2756-j7rr-9464 กระทบ <= 0.12.3) ทดสอบว่าเขียน/อ่านไฟล์ยังทำงานกับเวอร์ชันใหม่
 */
async function sampleBuffer(): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Tasks");
  ws.addRow(["Task", "Status", "Percent"]);
  ws.addRow(["Install robot", "In Progress", 40]);
  ws.getCell("B2").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF3B82F6" } };
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}

describe("exceljs with overridden unzipper", () => {
  it("writes and loads a workbook", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await sampleBuffer());
    const ws = wb.getWorksheet("Tasks");
    expect(ws?.getCell("A2").value).toBe("Install robot");
    expect(ws?.getCell("C2").value).toBe(40);
  });

  it("unzipper (version used by exceljs) opens an exceljs file and reads its parts", async () => {
    // หมายเหตุ: ExcelJS.stream.xlsx.WorkbookReader ของ exceljs 4.4.0 พังกับไฟล์ที่ exceljs เขียนเอง
    // ทั้งกับ unzipper 0.10 เดิมและ 0.12 (บั๊กของ exceljs) — แอปไม่ได้ใช้ ทดสอบ unzipper ตรงแทน
    const directory = await unzipper.Open.buffer(Buffer.from(await sampleBuffer()));
    const names = directory.files.map((f) => f.path);
    expect(names).toContain("xl/workbook.xml");
    expect(names).toContain("xl/worksheets/sheet1.xml");
    const sheet = directory.files.find((f) => f.path === "xl/worksheets/sheet1.xml");
    const xml = (await sheet!.buffer()).toString("utf8");
    expect(xml).toContain("<sheetData>");
  });

  it("exceljs resolves the patched unzipper", () => {
    const version = fromExceljs("unzipper/package.json").version as string;
    const [major, minor, patch] = version.split(".").map(Number);
    expect(major > 0 || minor > 12 || (minor === 12 && patch >= 4)).toBe(true);
  });
});
