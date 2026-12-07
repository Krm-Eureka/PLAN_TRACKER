import { ADMIN_CONTACT_EMAIL } from "@/constants/admin";
import { projectCodeKey } from "@/utils/projectCode";
import { formatDateTime } from "@/utils/date";
import crypto from "crypto";
import axios from "axios";
import { isAdminRole } from "@/lib/roles";
import type { SessionContext } from "@/lib/permissions";
import { isCancelStatus, isDoneStatus } from "@/constants/status";
import { MAX_ISSUE_DESCRIPTION_LENGTH } from "@/constants/issues";

export type LineQuickReplyItem = {
  type: "action";
  action:
    | { type: "message"; label: string; text: string }
    | { type: "postback"; label: string; data: string; displayText?: string };
};

export type LineMessage =
  | {
      type: "text";
      text: string;
      quickReply?: { items: LineQuickReplyItem[] };
    }
  | {
      type: "flex";
      altText: string;
      contents: Record<string, unknown>;
      quickReply?: { items: LineQuickReplyItem[] };
    }
  | {
      type: "image";
      originalContentUrl: string;
      previewImageUrl: string;
      quickReply?: { items: LineQuickReplyItem[] };
    };

export interface LineWebhookEvent {
  type: string;
  replyToken?: string;
  source?: {
    type?: string;
    userId?: string;
  };
  message?: {
    id?: string;
    type?: string;
    text?: string;
  };
  postback?: {
    data?: string;
  };
}

/**
 * Verifies the X-Line-Signature header (Base64-encoded HMAC-SHA256 of raw request body)
 * using constant-time comparison.
 */
export function verifyLineSignature(
  rawBody: string,
  signatureHeader: string | null,
  channelSecret: string
): boolean {
  if (!signatureHeader || !channelSecret) return false;
  try {
    const expected = crypto
      .createHmac("sha256", channelSecret)
      .update(rawBody, "utf8")
      .digest();
    const provided = Buffer.from(signatureHeader.trim(), "base64");
    if (expected.length !== provided.length) return false;
    return crypto.timingSafeEqual(expected, provided);
  } catch {
    return false;
  }
}

const LINK_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const LINK_CODE_LENGTH = 10;

/**
 * Generates a high-entropy 10-character alphanumeric link code (e.g. LINK-A9F3K2P8MN)
 * using unambiguous characters so brute-forcing within the 5-minute TTL is infeasible.
 */
export function generateLinkCode(): string {
  let suffix = "";
  for (let i = 0; i < LINK_CODE_LENGTH; i++) {
    suffix += LINK_CODE_ALPHABET[crypto.randomInt(0, LINK_CODE_ALPHABET.length)];
  }
  return `LINK-${suffix}`;
}

export function parseLinkCode(text: string): string | null {
  const match = text.trim().match(/^LINK-([A-Z0-9]{6,16})$/i);
  return match ? `LINK-${match[1].toUpperCase()}` : null;
}

/**
 * Extracts a leading Project Code + issue description from single-line / voice-keyboard text.
 * Examples:
 * - "26M018 มอเตอร์ดัง" -> { candidateCode: "26M018", description: "มอเตอร์ดัง" }
 * - "26IN001: แก้สิทธิ์" -> { candidateCode: "26IN001", description: "แก้สิทธิ์" }
 */
export function parseProjectIssueInput(
  text: string
): { candidateCode: string; description: string } | null {
  const trimmed = text.trim();
  const match = trimmed.match(/^([A-Za-z0-9][A-Za-z0-9_-]{1,29})\s*[:\-–]?\s+([\s\S]+)$/);
  if (!match) return null;
  const candidateCode = match[1].trim();
  const description = match[2].trim();
  if (!candidateCode || !description) return null;
  return { candidateCode, description };
}

export type ReportableProjectRow = {
  id: string;
  project_code: string | null;
  project_name: string | null;
  client_name: string | null;
  manager_id: string | null;
  status: string | null;
};

/**
 * โปรเจกต์ที่แจ้งปัญหาทาง LINE ได้: ทุกโปรเจกต์ที่มีรหัส ยกเว้นที่ยกเลิกแล้ว และโปรเจกต์ระบบ (NONE)
 * ไม่จำกัดตามสิทธิ์เห็นรายละเอียด — ช่างที่ไปช่วยหน้างานต้องแจ้งปัญหาโปรเจกต์ไหนก็ได้
 * (กติกาเดียวกับ createProjectIssue และหน้ารายชื่อโปรเจกต์บนเว็บ)
 * เรียงโปรเจกต์ที่ยังไม่เสร็จก่อน (โปรเจกต์ที่เสร็จแล้วยังแจ้งได้ สำหรับงานรับประกัน/ซ่อม)
 */
export function reportableIssueProjects(rows: ReportableProjectRow[]) {
  return rows
    .filter((p) => {
      const code = String(p.project_code || "").trim();
      return code !== "" && code.toUpperCase() !== "NONE" && !isCancelStatus(String(p.status || ""));
    })
    .map((p) => ({
      id: String(p.id),
      project_code: String(p.project_code || ""),
      project_name: String(p.project_name || ""),
      client_name: p.client_name ? String(p.client_name) : null,
      manager_id: p.manager_id ? String(p.manager_id) : "",
      isDone: isDoneStatus(String(p.status || "")),
    }))
    .sort((a, b) => Number(a.isDone) - Number(b.isDone));
}

/**
 * ข้อความ error สั้น ๆ ภาษาไทยสำหรับตอบใน LINE
 * (service คืนข้อความอังกฤษสำหรับเว็บ/ API — ไม่ส่งข้อความเทคนิคแบบ "Forbidden: …" ให้ช่างหน้างาน)
 */
export function lineErrorText(result: { status?: number; message?: string }): string {
  const msg = String(result.message || "");
  if (/[฀-๿]/.test(msg)) return msg; // service ตอบเป็นไทยอยู่แล้ว
  if (/subtask/i.test(msg)) return "งานหลักคำนวณจากงานย่อย กรุณาเปลี่ยนที่งานย่อยครับ";
  if (/does not accept issues/i.test(msg)) return "โปรเจกต์นี้ปิดรับแจ้งปัญหาแล้ว (ยกเลิกไปแล้ว)";
  if (/must not exceed/i.test(msg)) return `รายละเอียดยาวเกินไป (ไม่เกิน ${MAX_ISSUE_DESCRIPTION_LENGTH.toLocaleString("en-US")} ตัวอักษร)`;
  if (/description is required/i.test(msg)) return "กรุณาพิมพ์รายละเอียดปัญหาด้วยครับ";
  switch (result.status) {
    case 403:
      return "คุณไม่มีสิทธิ์ทำรายการนี้ หากคิดว่าควรทำได้ กรุณาแจ้ง PM หรือหัวหน้าครับ";
    case 404:
      return "ไม่พบรายการนี้แล้ว (อาจถูกลบหรือเปลี่ยนไป) กด 'งานของฉัน' เพื่อดูรายการล่าสุดครับ";
    case 400:
      return "ข้อมูลไม่ถูกต้อง กรุณาลองใหม่ครับ";
    case 429:
      return "ส่งถี่เกินไป กรุณารอสักครู่แล้วลองใหม่ครับ";
    default:
      return "ทำรายการไม่สำเร็จ กรุณาลองใหม่อีกครั้งครับ";
  }
}

/** postback ที่เป็นขั้นตอนของการแจ้งปัญหา — action อื่นต้องล้างสถานะ "กำลังแจ้งปัญหา" ที่ค้างอยู่ */
export const ISSUE_FLOW_POSTBACKS: ReadonlySet<string> = new Set(["start_issue", "pick_issue_project"]);

export function parsePostbackData(data: string): Record<string, string> {
  const params = new URLSearchParams(data);
  const result: Record<string, string> = {};
  params.forEach((value, key) => {
    result[key] = value;
  });
  return result;
}

export function getLineOaBasicId(): string | null {
  const raw = (
    process.env.LINE_OA_BASIC_ID ||
    process.env.NEXT_PUBLIC_LINE_OA_ID ||
    ""
  ).trim();
  if (!raw) return null;
  return raw.startsWith("@") ? raw : `@${raw}`;
}

export function buildLineSessionContext(user: {
  id: string;
  email: string;
  name_en: string;
  name_th: string;
  department_id: string | null;
  role_system: string | null;
}): SessionContext {
  return {
    id: user.id,
    token: "",
    email: user.email,
    name_en: user.name_en,
    name_th: user.name_th,
    department: user.department_id || "",
    role_system: user.role_system || "member",
    isAdmin: isAdminRole(user.role_system),
  };
}

function truncateLabel(text: string, max = 20): string {
  const clean = text.trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`;
}


export function buildHelpReply(): LineMessage {
  return {
    type: "text",
    text: [
      "คำสั่งที่ใช้งานได้:",
      "1) แจ้งปัญหาทันที: พิมพ์หรือพูดรหัสโปรเจกต์ตามด้วยปัญหา เช่น",
      "   26M018 มอเตอร์แกน X เสียงดัง",
      "2) แจ้งปัญหาแบบค้นหาโปรเจกต์: กด 'แจ้งปัญหา' แล้วพิมพ์รหัส/ชื่อโปรเจกต์/ลูกค้าบางส่วน",
      "3) ดู/อัปเดตงานของฉัน: กดปุ่ม 'งานของฉัน' ด้านล่าง",
      "4) ดูปัญหาที่ตัวเองแจ้ง: พิมพ์ 'ปัญหาของฉัน'",
      "5) หัวหน้า/ผู้รับผิดชอบ: พิมพ์ 'สรุปปัญหา' ดูภาพรวมปัญหาวันนี้",
      "6) สรุปโปรเจกต์: พิมพ์รหัสอย่างเดียว เช่น '26LA004' (หรือ 'โปรเจกต์ 26LA004')",
      "7) สถานะปัญหา: พิมพ์รหัส เช่น 'ISS-261130-AFBD'",
      "8) งานของฉัน: 'งานวันนี้' หรือ 'งานเลยกำหนด'",
      "9) แผนออกหน้างานของแผนก: 'แผนวันนี้' หรือ 'แผนพรุ่งนี้'",
      "10) ยกเลิกปัญหาที่แจ้งผิด: 'ยกเลิก ISS-...'",
      "11) อัปเดตความคืบหน้างาน: 'อัปเดต 26LA004 50%'",
    ].join("\n"),
  };
}

/** ค่าใน LineAccount.pending_project_id ที่หมายถึง "กำลังรอให้พิมพ์ค้นหาโปรเจกต์" */
export const ISSUE_SEARCH_PENDING = "__search__";

export type IssueProjectOption = {
  id: string;
  project_code: string;
  project_name: string;
  client_name?: string | null;
};

const MAX_PROJECT_BUTTONS = 12; // LINE quick reply สูงสุด 13 ปุ่ม (เผื่อปุ่มยกเลิก 1)

function projectButtons(projects: IssueProjectOption[]): LineQuickReplyItem[] {
  return projects.slice(0, MAX_PROJECT_BUTTONS).map((p) => ({
    type: "action" as const,
    action: {
      type: "postback" as const,
      label: truncateLabel(p.project_code || p.project_name, 20),
      data: `action=pick_issue_project&projectId=${encodeURIComponent(p.id)}`,
      displayText: `เลือกโปรเจกต์ ${p.project_code || p.project_name}`,
    },
  }));
}

const CANCEL_BUTTON: LineQuickReplyItem = {
  type: "action",
  action: { type: "message", label: "ยกเลิก", text: "ยกเลิก" },
};

/**
 * ค้นหาโปรเจกต์จากข้อความที่พิมพ์ (รหัส / ชื่อ / ลูกค้า บางส่วน, หลายคำ = ต้องตรงทุกคำ)
 * เรียงลำดับ: รหัสตรงทั้งหมด > รหัสขึ้นต้นด้วย > รหัสมีคำนี้ > ชื่อ/ลูกค้ามีคำนี้
 */
export function searchIssueProjects<T extends IssueProjectOption>(
  projects: T[],
  query: string
): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const tokens = q.split(/\s+/).filter(Boolean);
  const scored: { p: T; score: number; idx: number }[] = [];
  projects.forEach((p, idx) => {
    const code = (p.project_code || "").toLowerCase();
    const codeKey = projectCodeKey(p.project_code || "");
    const hay = `${code} ${codeKey.toLowerCase()} ${(p.project_name || "").toLowerCase()} ${(p.client_name || "").toLowerCase()}`;
    if (!tokens.every((t) => hay.includes(t) || codeKey === projectCodeKey(t))) return;
    let score = 3;
    if (code === q || codeKey === projectCodeKey(q)) score = 0;
    else if (code.startsWith(q)) score = 1;
    else if (code.includes(q)) score = 2;
    scored.push({ p, score, idx });
  });
  scored.sort((a, b) => a.score - b.score || a.idx - b.idx);
  return scored.map((x) => x.p);
}

/** ข้อความแรกเมื่อกด "แจ้งปัญหา": ให้พิมพ์ค้นหา พร้อมปุ่มโปรเจกต์ที่เกี่ยวกับผู้ใช้ */
export function buildProjectQuickReply(suggested: IssueProjectOption[]): LineMessage {
  const lines = [
    "แจ้งปัญหาโปรเจกต์ไหนครับ?",
    "พิมพ์รหัส ชื่อโปรเจกต์ หรือชื่อลูกค้าบางส่วนเพื่อค้นหา เช่น 26LA004 หรือ ASRS",
    "หรือพิมพ์ 'รหัสโปรเจกต์ ตามด้วยปัญหา' เพื่อแจ้งทันที",
  ];
  if (suggested.length > 0) lines.push("", "หรือกดเลือกโปรเจกต์ของคุณด้านล่าง");
  return {
    type: "text",
    text: lines.join("\n"),
    quickReply: { items: [CANCEL_BUTTON, ...projectButtons(suggested)] },
  };
}

/** ผลค้นหาโปรเจกต์ (กรณีพบมากกว่า 1 รายการ หรือไม่พบ) */
/** Looks like a project code (e.g. 26LA006, 26-J001, 25M00025-2) */
export function looksLikeProjectCode(text: string): boolean {
  return /^\d{2}-?[A-Za-z]{1,4}-?\d{1,6}(-\d+)?$/.test(text.trim());
}

/** Same year + type, closest number first (for "code not found" suggestions) */
export function similarProjectCodes<T extends IssueProjectOption>(projects: T[], code: string, limit = 5): T[] {
  const key = projectCodeKey(code);
  const m = key.match(/^(\d{2}[A-Z]+)(\d+)/);
  if (!m) return [];
  const [, prefix, num] = m;
  return projects
    .map((p) => ({ p, k: projectCodeKey(p.project_code) }))
    .filter(({ k }) => k.startsWith(prefix) && /^\d/.test(k.slice(prefix.length)))
    .map(({ p, k }) => ({ p, d: Math.abs(parseInt(k.slice(prefix.length), 10) - parseInt(num, 10)) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, limit)
    .map(({ p }) => p);
}

/** รหัสเพียว ๆ ที่ไม่มีในระบบ → ปุ่มรหัสใกล้เคียง (กดแล้วดูสรุปโปรเจกต์นั้น) */
export function buildProjectNotFoundReply(code: string, similar: IssueProjectOption[]): LineMessage {
  const lines = [`ไม่พบรหัสโปรเจกต์ ${truncateLabel(code, 20)}`];
  if (similar.length) {
    lines.push("", "รหัสใกล้เคียง กดเพื่อดูสรุป:", ...similar.map((p) => `• ${p.project_code} · ${truncateLabel(p.project_name, 40)}`));
  } else {
    lines.push("ลองพิมพ์รหัสอีกครั้ง หรือกด 'แจ้งปัญหา' เพื่อค้นหาจากชื่อโปรเจกต์/ลูกค้า");
  }
  return {
    type: "text",
    text: lines.join("\n"),
    quickReply: {
      items: similar.map((p) => ({
        type: "action" as const,
        action: { type: "message" as const, label: truncateLabel(p.project_code, 20), text: p.project_code },
      })),
    },
  };
}

export function buildCodeNotFoundReply(code: string, similar: IssueProjectOption[]): LineMessage {
  const lines = [`ไม่พบโปรเจกต์รหัส ${truncateLabel(code, 20)} ในสิทธิ์ของคุณ`];
  if (similar.length) {
    lines.push("", "รหัสใกล้เคียง กดเลือกแล้วพิมพ์ปัญหาอีกครั้ง:", ...similar.map((p) => `• ${p.project_code} · ${truncateLabel(p.project_name, 40)}`));
  } else {
    lines.push("ลองพิมพ์รหัสหรือชื่อโปรเจกต์ใหม่ หรือกด 'ยกเลิก'");
  }
  return {
    type: "text",
    text: lines.join("\n"),
    quickReply: { items: [CANCEL_BUTTON, ...projectButtons(similar)] },
  };
}

/**
 * ปุ่ม 'ช่วยเหลือ': ส่งรูปคู่มือคำสั่ง (public/line/help.jpg) แทนข้อความยาว
 * ถ้าไม่รู้ URL ของเว็บ (ไม่มี NEXTAUTH_URL ที่เป็น https) ใช้ข้อความแทน
 */
export function buildHelpImageReply(): LineMessage {
  const base = (process.env.NEXTAUTH_URL || "").replace(/\/$/, "");
  if (!base.startsWith("https://")) return buildHelpReply();
  return {
    type: "image",
    originalContentUrl: `${base}/line/help.jpg`,
    previewImageUrl: `${base}/line/help-preview.jpg`,
  };
}

/**
 * LINE ที่ยังไม่ผูกกับบัญชีในระบบ (ไม่เคยเชื่อม หรือยกเลิกไปแล้ว):
 * ปุ่ม "เชื่อมต่อกับระบบ" (เปิดหน้า Settings ในเบราว์เซอร์ของเครื่อง — Google login ใช้ใน LINE ไม่ได้)
 * และปุ่ม "ติดต่อผู้ดูแลระบบ"
 */
export function buildNotLinkedReply(opts: { welcome?: boolean } = {}): LineMessage {
  const base = (process.env.NEXTAUTH_URL || "").replace(/\/$/, "");
  const settingsUrl = `${base}/settings?openExternalBrowser=1`;
  return {
    type: "flex",
    altText: opts.welcome
      ? "ยินดีต้อนรับสู่ Eureka Dept Plan — กดเชื่อมต่อระบบเพื่อเริ่มใช้งาน"
      : "ยังไม่ได้เชื่อมต่อ LINE กับระบบ — กดเชื่อมต่อหรือติดต่อผู้ดูแลระบบ",
    contents: {
      type: "bubble",
      size: "kilo",
      body: {
        type: "box",
        layout: "vertical",
        spacing: "sm",
        contents: [
          {
            type: "text",
            text: opts.welcome ? "ยินดีต้อนรับสู่ Eureka Dept Plan 👋" : "ยังไม่ได้เชื่อมต่อบัญชี",
            weight: "bold",
            size: "md",
            color: "#059669",
            wrap: true,
          },
          {
            type: "text",
            text: opts.welcome
              ? "ผู้ช่วยแจ้งปัญหาและติดตามงานโปรเจกต์ของบริษัท\nเริ่มใช้งาน: กด 'เชื่อมต่อระบบ' แล้วล็อกอินด้วยอีเมลบริษัท เพื่อดูงานของคุณและแจ้งปัญหาได้จากมือถือ"
              : "เชื่อมต่อ LINE กับบัญชีบริษัทเพื่อแจ้งปัญหาและดูงานของคุณ (ถ้าเคยเชื่อมแล้วยกเลิกไป ก็เชื่อมใหม่ได้ที่ปุ่มด้านล่าง)",
            size: "sm",
            wrap: true,
            color: "#1e293b",
          },
          {
            type: "text",
            text: "ล็อกอินด้วยอีเมลบริษัท → กด 'Connect with LINE' หรือขอรหัส LINK- แล้วส่งมาที่แชตนี้",
            size: "xs",
            wrap: true,
            color: "#64748b",
          },
        ],
      },
      footer: {
        type: "box",
        layout: "vertical",
        spacing: "sm",
        contents: [
          ...(base.startsWith("https://")
            ? [{
                type: "button",
                style: "primary",
                height: "sm",
                color: "#059669",
                action: { type: "uri", label: "เชื่อมต่อกับระบบ", uri: settingsUrl },
              }]
            : []),
          {
            type: "button",
            style: "secondary",
            height: "sm",
            action: { type: "postback", label: "ติดต่อผู้ดูแลระบบ", data: "action=contact_admin", displayText: "ติดต่อผู้ดูแลระบบ" },
          },
        ],
      },
    },
  };
}

/** หลังกด "ติดต่อผู้ดูแลระบบ": ขอให้พิมพ์ข้อความที่จะส่งถึงแอดมิน */
export function buildContactAdminReply(): LineMessage {
  return {
    type: "text",
    text: "พิมพ์ข้อความที่ต้องการแจ้งผู้ดูแลระบบได้เลยครับ (ภายใน 10 นาที)\nเช่น ชื่อ แผนก และสิ่งที่ต้องการ — ระบบจะส่งต่อให้ทาง LINE\nหรือพิมพ์ 'ยกเลิก'",
    quickReply: { items: [CANCEL_BUTTON] },
  };
}

export function buildContactLimitReply(): LineMessage {
  return {
    type: "text",
    text: `วันนี้ส่งข้อความถึงผู้ดูแลระบบครบจำนวนแล้วครับ ลองใหม่พรุ่งนี้ หรือติดต่อ ${ADMIN_CONTACT_EMAIL}`,
  };
}

export function buildContactResultReply(result: "sent" | "no_admin" | "no_quota" | "failed"): LineMessage {
  const text =
    result === "sent"
      ? "ส่งข้อความถึงผู้ดูแลระบบแล้วครับ 👍 ผู้ดูแลระบบจะติดต่อกลับ"
      : `ส่งต่อทาง LINE ไม่ได้ในตอนนี้ กรุณาติดต่อ ${ADMIN_CONTACT_EMAIL} ครับ`;
  return { type: "text", text };
}

/** บัญชี LINE ที่แอดมินระงับสิทธิ์: กดได้แค่ติดต่อผู้ดูแลระบบ */
export function buildSuspendedReply(): LineMessage {
  return {
    type: "flex",
    altText: "บัญชี LINE นี้ถูกระงับสิทธิ์ — ติดต่อผู้ดูแลระบบ",
    contents: {
      type: "bubble",
      size: "kilo",
      body: {
        type: "box",
        layout: "vertical",
        spacing: "sm",
        contents: [
          { type: "text", text: "บัญชีนี้ถูกระงับสิทธิ์", weight: "bold", size: "md", color: "#dc2626" },
          {
            type: "text",
            text: "ใช้คำสั่งของระบบไม่ได้ชั่วคราว กรุณาติดต่อผู้ดูแลระบบ",
            size: "sm",
            wrap: true,
            color: "#1e293b",
          },
        ],
      },
      footer: {
        type: "box",
        layout: "vertical",
        contents: [
          {
            type: "button",
            style: "secondary",
            height: "sm",
            action: { type: "postback", label: "ติดต่อผู้ดูแลระบบ", data: "action=contact_admin", displayText: "ติดต่อผู้ดูแลระบบ" },
          },
        ],
      },
    },
  };
}

export function buildProjectSearchResults(
  query: string,
  matches: IssueProjectOption[]
): LineMessage {
  if (matches.length === 0) {
    return {
      type: "text",
      text: `ไม่พบโปรเจกต์ที่ตรงกับ "${truncateLabel(query, 40)}" ในสิทธิ์ของคุณ\nลองพิมพ์รหัสหรือชื่ออื่น หรือกด 'ยกเลิก'`,
      quickReply: { items: [CANCEL_BUTTON] },
    };
  }
  const shown = matches.slice(0, MAX_PROJECT_BUTTONS);
  const list = shown.map((p) => `• ${p.project_code} · ${truncateLabel(p.project_name, 40)}`);
  const more =
    matches.length > shown.length
      ? [`(พบทั้งหมด ${matches.length} รายการ แสดง ${shown.length} รายการแรก พิมพ์เพิ่มเพื่อให้แคบลง)`]
      : [];
  return {
    type: "text",
    text: [`พบ ${matches.length} โปรเจกต์ กดเลือกด้านล่าง:`, ...list, ...more].join("\n"),
    quickReply: { items: [CANCEL_BUTTON, ...projectButtons(shown)] },
  };
}

export function buildMyTasksCarousel(
  tasks: Array<{
    id: string;
    task_name: string;
    status: string;
    due_date: string | null;
    percent_complete: string | null;
    project?: { project_code: string; project_name: string } | null;
  }>
): LineMessage {
  if (tasks.length === 0) {
    return {
      type: "text",
      text: "ตอนนี้คุณไม่มีงานค้างอยู่ครับ",
    };
  }

  const statusChoices = ["In Progress", "Review", "Done", "On Hold"];

  const bubbles = tasks.slice(0, 10).map((t) => {
    const projectLabel = t.project
      ? `${t.project.project_code} · ${t.project.project_name}`
      : "No Project";
    const pct = t.percent_complete ? `${t.percent_complete}%` : "0%";
    const currentStatus = t.status || "To Do";

    const actionButtons = statusChoices
      .filter((s) => s.toLowerCase() !== currentStatus.toLowerCase())
      .slice(0, 4)
      .map((targetStatus) => ({
        type: "button",
        style: targetStatus === "Done" ? "primary" : "secondary",
        height: "sm",
        action: {
          type: "postback",
          label: truncateLabel(`เปลี่ยนเป็น ${targetStatus}`, 40),
          data: `action=task_status&taskId=${encodeURIComponent(t.id)}&status=${encodeURIComponent(targetStatus)}`,
          displayText: `อัปเดต "${truncateLabel(t.task_name, 20)}" → ${targetStatus}`,
        },
      }));

    return {
      type: "bubble",
      size: "kilo",
      body: {
        type: "box",
        layout: "vertical",
        spacing: "sm",
        contents: [
          {
            type: "text",
            text: projectLabel,
            size: "xs",
            color: "#059669",
            weight: "bold",
            wrap: true,
          },
          {
            type: "text",
            text: t.task_name,
            size: "md",
            weight: "bold",
            wrap: true,
            maxLines: 2,
          },
          {
            type: "text",
            text: `สถานะ: ${currentStatus} (${pct})`,
            size: "xs",
            color: "#475569",
          },
          {
            type: "text",
            text: `กำหนดส่ง: ${t.due_date || "-"}`,
            size: "xs",
            color: "#64748b",
          },
        ],
      },
      footer: {
        type: "box",
        layout: "vertical",
        spacing: "xs",
        contents: actionButtons,
      },
    };
  });

  return {
    type: "flex",
    altText: `งานของคุณ (${tasks.length} รายการ)`,
    contents: {
      type: "carousel",
      contents: bubbles,
    },
  };
}

/**
 * "asrs เทสระบบ" while choosing a project: the leading words name the project
 * (exactly one match, or an exact code) and the rest is the issue details.
 */
export function splitProjectAndDetails<T extends IssueProjectOption>(projects: T[], text: string): { project: T; description: string } | null {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  for (let k = tokens.length - 1; k >= 1; k--) {
    const prefix = tokens.slice(0, k).join(" ");
    const description = tokens.slice(k).join(" ");
    const matches = searchIssueProjects(projects, prefix);
    if (matches.length === 1) return { project: matches[0], description };
    const exact = matches.find((p) => projectCodeKey(p.project_code) === projectCodeKey(prefix));
    if (exact) return { project: exact, description };
  }
  return null;
}

export function buildIssueCreatedReply(issue: {
  id: string;
  issue_code: string;
  project_code: string;
  project_name: string;
  reporter_name: string;
  description: string;
  status: string;
  created_at: Date;
}): LineMessage {
  const reportedTime = formatDateTime(issue.created_at);

  return {
    type: "flex",
    altText: `บันทึกปัญหา ${issue.issue_code} (${issue.project_code})`,
    contents: {
      type: "bubble",
      size: "kilo",
      body: {
        type: "box",
        layout: "vertical",
        spacing: "sm",
        contents: [
          {
            type: "text",
            text: `บันทึกปัญหาสำเร็จ · ${issue.issue_code}`,
            weight: "bold",
            size: "sm",
            color: "#059669",
          },
          {
            type: "text",
            text: `${issue.project_code} · ${issue.project_name}`,
            weight: "bold",
            size: "md",
            wrap: true,
          },
          {
            type: "text",
            text: issue.description,
            size: "sm",
            wrap: true,
            color: "#1e293b",
          },
          {
            type: "text",
            text: `ผู้แจ้ง: ${issue.reporter_name}\nเวลา: ${reportedTime}\nสถานะ: ${issue.status}`,
            size: "xs",
            color: "#64748b",
            wrap: true,
          },
        ],
      },
    },
  };
}

export async function replyLineMessage(
  replyToken: string | undefined,
  messages: LineMessage[]
): Promise<void> {
  const token = process.env.LINE_CHANNEL_ACCESS_TOKEN;
  if (!replyToken || !token || messages.length === 0) return;

  try {
    const res = await axios.post(
      "https://api.line.me/v2/bot/message/reply",
      {
        replyToken,
        messages: messages.slice(0, 5),
      },
      {
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        timeout: 10_000,
        validateStatus: () => true,
      }
    );

    if (res.status < 200 || res.status >= 300) {
      console.error("LINE reply API failed:", res.status, res.data);
    }
  } catch (error) {
    console.error("LINE reply API error:", error);
  }
}

export async function getLineUserProfile(
  lineUserId: string
): Promise<{ displayName?: string }> {
  const token = process.env.LINE_CHANNEL_ACCESS_TOKEN;
  if (!token || !lineUserId) return {};

  try {
    const res = await axios.get(
      `https://api.line.me/v2/bot/profile/${encodeURIComponent(lineUserId)}`,
      {
        headers: { Authorization: `Bearer ${token}` },
        timeout: 10_000,
        validateStatus: () => true,
      }
    );
    if (res.status < 200 || res.status >= 300) return {};
    const data = (res.data || {}) as { displayName?: string };
    return { displayName: data.displayName };
  } catch {
    return {};
  }
}

/**
 * ส่งข้อความ push ถึงผู้ใช้คนเดียว (นับโควต้ารายเดือนของ LINE OA)
 * ใช้เฉพาะสรุปรายวันและแจ้งเครื่องหยุด — ผู้เรียกต้องเช็กโควต้าก่อน (lineQuota.canSpendQuota)
 */
export async function pushLineMessage(to: string, messages: LineMessage[]): Promise<boolean> {
  const token = process.env.LINE_CHANNEL_ACCESS_TOKEN;
  if (!to || !token || messages.length === 0) return false;
  try {
    const res = await axios.post(
      "https://api.line.me/v2/bot/message/push",
      { to, messages: messages.slice(0, 5) },
      {
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        timeout: 10_000,
        validateStatus: () => true,
      }
    );
    if (res.status < 200 || res.status >= 300) {
      console.error("LINE push API failed:", res.status, res.data);
      return false;
    }
    return true;
  } catch (error) {
    console.error("LINE push API error:", error);
    return false;
  }
}
