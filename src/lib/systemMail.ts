import { google } from "@/lib/googleClient";

/**
 * ส่งอีเมลจากบัญชีระบบ (ใช้ตอนไม่มีผู้ใช้ login อยู่ เช่น สรุปรายวัน 19:00)
 *
 * ตั้งค่า (Vercel env):
 *  - SYSTEM_MAIL_FROM            อีเมลบัญชีระบบ เช่น tracker@eurekaautomation.co.th
 *  - SYSTEM_MAIL_REFRESH_TOKEN   refresh token ของบัญชีนั้น (scope gmail.send)
 *  - GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET (มีอยู่แล้ว)
 * ยังไม่ตั้ง → ไม่ส่ง (คืน not_configured)
 * ส่งได้เฉพาะอีเมลในโดเมนบริษัท (COMPANY_DOMAIN)
 */
export type SendResult = { ok: true } | { ok: false; reason: string };

export function isSystemMailConfigured(): boolean {
  return Boolean(
    process.env.SYSTEM_MAIL_FROM?.trim() &&
      process.env.SYSTEM_MAIL_REFRESH_TOKEN?.trim() &&
      process.env.GOOGLE_CLIENT_ID &&
      process.env.GOOGLE_CLIENT_SECRET
  );
}

/** หัวเรื่องภาษาไทยต้อง encode แบบ RFC 2047 */
export function encodeHeader(v: string): string {
  return `=?UTF-8?B?${Buffer.from(v, "utf8").toString("base64")}?=`;
}

function allowedRecipient(email: string): boolean {
  const domain = (process.env.COMPANY_DOMAIN || "").toLowerCase().trim();
  const e = email.toLowerCase().trim();
  return Boolean(domain) && e.endsWith(`@${domain}`) && !/[\r\n,;]/.test(e);
}

export async function sendSystemMail(p: { to: string; subject: string; html: string }): Promise<SendResult> {
  if (!isSystemMailConfigured()) return { ok: false, reason: "not_configured" };
  if (!allowedRecipient(p.to)) return { ok: false, reason: "recipient_not_allowed" };

  try {
    const auth = new google.auth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET);
    auth.setCredentials({ refresh_token: process.env.SYSTEM_MAIL_REFRESH_TOKEN!.trim() });
    const gmail = google.gmail({ version: "v1", auth });
    const from = process.env.SYSTEM_MAIL_FROM!.trim();
    const mime = [
      `From: ${encodeHeader("Project Tracker")} <${from}>`,
      `To: ${p.to}`,
      `Subject: ${encodeHeader(p.subject)}`,
      "MIME-Version: 1.0",
      'Content-Type: text/html; charset="UTF-8"',
      "Content-Transfer-Encoding: base64",
      "",
      Buffer.from(p.html, "utf8").toString("base64"),
    ].join("\r\n");
    await gmail.users.messages.send({
      userId: "me",
      requestBody: { raw: Buffer.from(mime).toString("base64url") },
    });
    return { ok: true };
  } catch (error) {
    console.error("sendSystemMail error:", error);
    return { ok: false, reason: "send_failed" };
  }
}
