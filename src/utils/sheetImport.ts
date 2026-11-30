/**
 * อ่านชีต "Summary plan 2026" (ไฟล์ CSV ที่ดาวน์โหลดจาก Google Sheets) → รายการโปรเจกต์ที่จะนำเข้า
 * ดึงแค่ Project No. / Project Name / Customer + วันเริ่ม–จบจากไทม์ไลน์รายวัน (ถ้ามี)
 * ส่วนคำนวณล้วน ใช้ได้ทั้งฝั่งเว็บและเซิร์ฟเวอร์
 */
import { normalizeNewProjectCode } from "@/utils/projectCode";

export type SheetRow = {
  rowNo: number; // แถวในชีต (เริ่ม 1)
  rawCode: string;
  code: string | null; // หลังแปลงเป็นรูปแบบมาตรฐาน (null = แปลงไม่ได้)
  name: string;
  customer: string;
  start: string | null; // YYYY-MM-DD
  end: string | null;
};

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let f = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') {
        f += '"';
        i++;
      } else if (c === '"') q = false;
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ",") {
      row.push(f);
      f = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(f);
      rows.push(row);
      row = [];
      f = "";
    } else f += c;
  }
  if (f || row.length) {
    row.push(f);
    rows.push(row);
  }
  return rows;
}

const clean = (s: string | undefined) => String(s ?? "").replace(/\s+/g, " ").trim();

function addDays(isoStart: string, n: number): string {
  const d = new Date(`${isoStart}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * @param timelineStart วันที่ของคอลัมน์วันแรกในไทม์ไลน์ (ชีต 2026 เริ่ม 2025-01-01)
 */
export function parseSummarySheet(text: string, timelineStart = "2025-01-01"): SheetRow[] {
  const grid = parseCsv(text.replace(/^﻿/, ""));
  const headerIdx = grid.findIndex((r) => r.some((c) => clean(c).toLowerCase() === "project no."));
  if (headerIdx < 0) return [];
  const header = grid[headerIdx].map((c) => clean(c).toLowerCase());
  const codeCol = header.indexOf("project no.");
  const nameCol = header.indexOf("project name");
  const custCol = header.indexOf("customer");
  if (nameCol < 0) return [];
  // คอลัมน์วันแรก = ช่องแรกหลังคอลัมน์ข้อมูลที่หัวเป็น "1"
  const firstDayCol = header.findIndex((c, i) => i > Math.max(codeCol, nameCol, custCol) && c === "1");

  const out: SheetRow[] = [];
  for (let r = headerIdx + 1; r < grid.length; r++) {
    const row = grid[r];
    const rawCell = clean(row[codeCol]);
    let name = clean(row[nameCol]);
    if (!rawCell || !name) continue;
    if (/^project\s/i.test(rawCell) || /new project/i.test(name)) continue; // แถวหัวกลุ่ม

    // "25-M0041-1 Bom 110,200" → รหัส "25-M0041-1" + ต่อท้ายชื่อด้วย "Bom 110,200"
    const [rawCode, ...rest] = rawCell.split(" ");
    if (rest.length) name = `${name} (${rest.join(" ")})`;

    let start: string | null = null;
    let end: string | null = null;
    if (firstDayCol >= 0) {
      for (let c = firstDayCol; c < row.length; c++) {
        if (clean(row[c])) {
          const day = addDays(timelineStart, c - firstDayCol);
          if (!start) start = day;
          end = day;
        }
      }
    }
    out.push({
      rowNo: r + 1,
      rawCode,
      code: normalizeNewProjectCode(rawCode),
      name,
      customer: custCol >= 0 ? clean(row[custCol]) : "",
      start,
      end,
    });
  }
  return out;
}

export type ImportGroup = "ready" | "duplicate" | "invalid" | "exists";

/** แบ่งกลุ่มสำหรับหน้า preview (รหัสเทียบแบบตัวพิมพ์ใหญ่หลังแปลงแล้ว) */
export function classifyRows(
  rows: { code: string | null; skip?: boolean }[],
  existingCodes: string[]
): ImportGroup[] {
  const existing = new Set(existingCodes.map((c) => (normalizeNewProjectCode(c) || c).toUpperCase()));
  const count = new Map<string, number>();
  rows.forEach((r) => {
    if (r.code && !r.skip) count.set(r.code.toUpperCase(), (count.get(r.code.toUpperCase()) || 0) + 1);
  });
  return rows.map((r) => {
    if (!r.code) return "invalid";
    const k = r.code.toUpperCase();
    if (existing.has(k)) return "exists";
    if (!r.skip && (count.get(k) || 0) > 1) return "duplicate";
    return "ready";
  });
}
