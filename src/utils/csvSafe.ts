/**
 * ค่าที่ส่งออกเป็น CSV / Excel อย่างปลอดภัย (pure)
 * กัน CSV / Formula Injection: ข้อความที่ขึ้นต้นด้วย = + - @ หรือ tab/CR จะถูกเติม ' นำหน้า
 * (เช่น ชื่องาน "=HYPERLINK(...)" จะไม่กลายเป็นสูตรเมื่อเปิดใน Excel)
 */

const FORMULA_START = /^[=+\-@\t\r]/;

/** ข้อความสำหรับใส่ในเซลล์ Excel / CSV (ยังไม่ quote) */
export function spreadsheetText(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = v instanceof Date ? v.toISOString() : typeof v === "string" ? v : typeof v === "object" ? JSON.stringify(v) : String(v);
  return FORMULA_START.test(s) ? `'${s}` : s;
}

/** หนึ่งเซลล์ของ CSV (กันสูตร + quote ตามมาตรฐาน RFC 4180) */
export function csvCell(v: unknown): string {
  const s = spreadsheetText(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** หนึ่งบรรทัดของ CSV */
export function csvRow(values: unknown[]): string {
  return values.map(csvCell).join(",");
}
