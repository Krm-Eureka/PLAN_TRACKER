import { safeErrorMessage } from "@/lib/apiError";
import { NextRequest, NextResponse } from "next/server";
import { getSessionContext } from "@/lib/permissions";
import { authOptions } from "@/app/api/auth/[...nextauth]/route";
import { sendCleanReply } from "@/lib/googleMail";
import { parseRecipients } from "@/utils/recipients";
import { validateHeaderFields } from "@/lib/mailHeaders";
import { enforceRateLimit } from "@/lib/rateLimitGuard";
import { getQuota } from "@/lib/limitService";
import { denyInactive } from "@/lib/adminGuard";
import { mailSendPayload, parseJson } from "@/lib/validation";
import { normalizePdfBase64, sanitizePdfFilename } from "@/utils/mime";

const EMAIL_RE = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;

/**
 * ตรวจผู้รับ: รูปแบบอีเมลต้องถูกต้อง, ไม่เกิน maxRecipients (แอดมินตั้งได้: quota.mail_max_recipients)
 * ถ้าตั้ง MAIL_ALLOWED_DOMAINS (คั่นด้วย comma) จะส่งได้เฉพาะโดเมนเหล่านั้น
 */
function validateRecipients(to: unknown, cc: unknown, maxRecipients: number): string | null {
  // ใช้ parser เดียวกับหน้าเว็บ — รองรับชื่อที่มี comma ในเครื่องหมายคำพูด เช่น "Doe, John" <john@x.com>
  const raw = [to, cc].filter(Boolean).map(String).join(", ");
  const list = parseRecipients(raw).map((r) => r.email.toLowerCase());

  // ส่วนที่ parser อ่านไม่ออก (ไม่มีรูปแบบอีเมล) = ผู้รับไม่ถูกต้อง
  const leftover = raw
    .replace(/(?:"[^"]*"|[^,;<>\n"]*?)\s*<[^>]+>|[^\s,;<>"]+@[^\s,;<>"]+/g, "")
    .replace(/[\s,;]/g, "");
  if (leftover) return `Invalid recipient: ${leftover.slice(0, 60)}`;

  if (list.length === 0) return "No recipients";
  if (list.length > maxRecipients) return `Too many recipients (max ${maxRecipients})`;

  const bad = list.find((e) => !EMAIL_RE.test(e));
  if (bad) return `Invalid email address: ${bad}`;

  const allowed = (process.env.MAIL_ALLOWED_DOMAINS || "")
    .split(",")
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);
  if (allowed.length > 0) {
    const outside = list.find((e) => !allowed.includes(e.split("@")[1]));
    if (outside) return `Recipient domain not allowed: ${outside}`;
  }
  return null;
}

export async function POST(req: NextRequest) {
  try {
    const session = await getSessionContext();
    const denied = denyInactive(session);
    if (denied) return denied;
    const token = session?.token;
    
    if (!token) {
      return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    }

    const parsed = await parseJson(req, mailSendPayload);
    if (!parsed.ok) return parsed.response;
    const { to, cc, subject, htmlBody, threadId, inReplyTo, references } = parsed.data;

    const recipientError = validateRecipients(to, cc, await getQuota("mail_max_recipients"));
    if (recipientError) {
      return NextResponse.json({ status: "error", message: recipientError }, { status: 400 });
    }
    // ค่าที่ถูกใส่ลง header ของอีเมลตรง ๆ: ห้ามมีขึ้นบรรทัดใหม่ (กันแทรก header เช่น Bcc ข้าม MAIL_ALLOWED_DOMAINS)
    const headerError = validateHeaderFields({ to, cc, threadId, inReplyTo, references });
    if (headerError) {
      return NextResponse.json({ status: "error", message: headerError }, { status: 400 });
    }
    // ไฟล์แนบ: ส่งมาแล้วต้องเป็น PDF base64 ที่ถูกต้อง · ชื่อไฟล์ถูกทำความสะอาด (ไม่ปฏิเสธ)
    let pdfBase64: string | undefined;
    let pdfFilename: string | undefined;
    if (parsed.data.pdfBase64) {
      const pdf = normalizePdfBase64(parsed.data.pdfBase64);
      if (!pdf) return NextResponse.json({ status: "error", message: "Invalid PDF attachment" }, { status: 400 });
      pdfBase64 = pdf;
      pdfFilename = sanitizePdfFilename(parsed.data.pdfFilename);
    }
    const limited = await enforceRateLimit("mail_send", session?.id);
    if (limited) return limited;

    const result = await sendCleanReply(token, {
      to,
      cc: cc ?? undefined,
      subject,
      htmlBody,
      threadId: threadId ?? undefined,
      inReplyTo: inReplyTo ?? undefined,
      references: references ?? undefined,
      pdfBase64,
      pdfFilename
    });

    return NextResponse.json({ 
      status: "success", 
      message: "Email sent successfully",
      data: result
    });

  } catch (error: any) {
    console.error("API error sending email:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to send email") }, { status: 500 });
  }
}
