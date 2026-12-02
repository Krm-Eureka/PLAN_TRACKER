/**
 * ตรวจค่าที่ประกอบเป็น header ของอีเมล (To/Cc/In-Reply-To/References/ชื่อไฟล์แนบ)
 * ห้าม CR/LF/NUL ทุกช่อง และชื่อไฟล์ห้ามมี " หรือ \ (อยู่ใน filename="...")
 */
export function validateHeaderFields(f: Record<string, unknown>): string | null {
  for (const [key, value] of Object.entries(f)) {
    if (value === undefined || value === null || value === "") continue;
    const s = String(value);
    if (/[\r\n\0]/.test(s)) return `Invalid ${key}`;
    if (s.length > 2000) return `${key} too long`;
  }
  if (f.pdfFilename && /["\\/]/.test(String(f.pdfFilename))) return "Invalid pdfFilename";
  return null;
}
