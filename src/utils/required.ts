/**
 * ช่องบังคับ: ใช้คู่กับ <RequiredMark /> และปิดปุ่มบันทึกจนกว่าจะกรอกครบ
 * ค่าว่าง = null/undefined/สตริงว่างหรือมีแต่ช่องว่าง/อาร์เรย์ว่าง
 */
export function isBlank(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === "number") return !Number.isFinite(value);
  return String(value).trim() === "";
}

/** มีช่องบังคับที่ยังว่างอยู่หรือไม่ */
export function hasBlank(...values: unknown[]): boolean {
  return values.some(isBlank);
}
