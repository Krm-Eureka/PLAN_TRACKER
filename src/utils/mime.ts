/**
 * สร้างอีเมล MIME แบบปลอดภัย (pure — ไม่มี I/O) ใช้กับ Gmail API ใน src/lib/googleMail.ts
 * - Subject เข้ารหัส RFC 2047 (ภาษาไทยไม่เพี้ยน และ CR/LF แทรก header ไม่ได้)
 * - ไฟล์แนบ PDF: ตรวจ base64 จริง + ชื่อไฟล์ถูกทำความสะอาด (ไม่มี path, อักขระพิเศษ)
 */

/**
 * RFC 2047 encoded-word (B) — ASCII ล้วนที่พิมพ์ได้ส่งตรง, ที่เหลือแบ่งเป็นท่อนละไม่เกิน 45 ไบต์ UTF-8
 * (encoded-word แต่ละคำยาวไม่เกิน 75 ตัวอักษร) โดยไม่ตัดกลางตัวอักษร · ตัด CR/LF ทิ้งเสมอ
 */
export function encodeMimeHeader(value: string): string {
  const v = value.replace(/[\r\n\0]+/g, " ");
  if (/^[\x20-\x7e]*$/.test(v)) return v;
  const words: string[] = [];
  let chunk = "";
  for (const ch of v) {
    if (Buffer.byteLength(chunk + ch, "utf8") > 45) {
      words.push(chunk);
      chunk = "";
    }
    chunk += ch;
  }
  if (chunk) words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w, "utf8").toString("base64")}?=`).join(" ");
}

const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * PDF base64 จากหน้าเว็บ → base64 ล้วน หรือ null ถ้าไม่ใช่ PDF base64 ที่ถูกต้อง
 * ตัด data URI prefix และช่องว่าง/ขึ้นบรรทัด, ตรวจรูปแบบ base64 และหัวไฟล์ %PDF
 */
export function normalizePdfBase64(input: string | null | undefined): string | null {
  if (!input) return null;
  let s = String(input).trim();
  const comma = s.indexOf("base64,");
  if (s.startsWith("data:") && comma !== -1) s = s.slice(comma + "base64,".length);
  s = s.replace(/\s+/g, "");
  if (!s || s.length % 4 !== 0 || !B64_RE.test(s)) return null;
  if (!Buffer.from(s.slice(0, 8), "base64").toString("latin1").startsWith("%PDF")) return null;
  return s;
}

/**
 * ชื่อไฟล์แนบ: ตัด path (/ \), อักขระควบคุม, " ; และจุดนำหน้า (กัน ../ และ .hidden) · บังคับนามสกุล .pdf
 * ว่างหลังทำความสะอาด → "report.pdf"
 */
export function sanitizePdfFilename(input: string | null | undefined): string {
  let s = String(input ?? "");
  s = s.split(/[\\/]/).pop() ?? "";
  s = s.replace(/[\u0000-\u001f\u007f";\\/]/g, "").replace(/\.{2,}/g, ".").replace(/^[.\s]+/, "").trim();
  if (!s) return "report.pdf";
  if (!/\.pdf$/i.test(s)) s = `${s.replace(/\.+$/, "")}.pdf`;
  if (s.length > 120) s = `${s.slice(0, 116)}.pdf`;
  return s;
}

export type MimeParams = {
  to: string;
  cc?: string | null;
  subject: string;
  htmlBody: string;
  inReplyTo?: string | null;
  references?: string | null;
  pdfBase64?: string | null;
  pdfFilename?: string | null;
};

/**
 * ประกอบอีเมล MIME — multipart/mixed เฉพาะเมื่อมีทั้ง PDF ที่ถูกต้องและชื่อไฟล์
 * boundary ให้มาจากผู้เรียก (ทดสอบได้)
 */
export function buildMimeMessage(p: MimeParams, boundaries: { mixed: string; alt: string }): string {
  const pdf = p.pdfFilename ? normalizePdfBase64(p.pdfBase64) : null;
  const name = pdf ? sanitizePdfFilename(p.pdfFilename) : null;
  const lines: string[] = [];
  lines.push(`To: ${p.to}`);
  if (p.cc) lines.push(`Cc: ${p.cc}`);
  lines.push(`Subject: ${encodeMimeHeader(p.subject)}`);
  lines.push("MIME-Version: 1.0");
  if (p.inReplyTo) {
    lines.push(`In-Reply-To: ${p.inReplyTo}`);
    lines.push(`References: ${p.references ? `${p.references} ${p.inReplyTo}` : p.inReplyTo}`);
  }
  let email = lines.join("\r\n") + "\r\n";
  if (pdf && name) {
    email += `Content-Type: multipart/mixed; boundary="${boundaries.mixed}"\r\n\r\n`;
    email += `--${boundaries.mixed}\r\n`;
  }
  email += `Content-Type: multipart/alternative; boundary="${boundaries.alt}"\r\n\r\n`;
  email += `--${boundaries.alt}\r\n`;
  email += `Content-Type: text/html; charset="UTF-8"\r\n\r\n`;
  email += `${p.htmlBody}\r\n\r\n`;
  email += `--${boundaries.alt}--\r\n\r\n`;
  if (pdf && name) {
    const ascii = name.replace(/[^\x20-\x7e]/g, "_");
    const star = `UTF-8''${encodeURIComponent(name)}`;
    email += `--${boundaries.mixed}\r\n`;
    email += `Content-Type: application/pdf; name="${ascii}"\r\n`;
    email += `Content-Disposition: attachment; filename="${ascii}"; filename*=${star}\r\n`;
    email += `Content-Transfer-Encoding: base64\r\n\r\n`;
    // บรรทัดละ 76 ตัวอักษรตาม RFC 2045
    email += `${pdf.replace(/.{1,76}/g, "$&\r\n")}\r\n`;
    email += `--${boundaries.mixed}--\r\n`;
  }
  return email;
}
