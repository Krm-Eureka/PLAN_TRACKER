/**
 * ทะเบียนโควต้า/เพดานที่แอดมิน (Admin, Super Admin) แก้ได้จากหน้า Settings › Limits โดยไม่ต้องแก้โค้ด
 * - ค่าในตารางนี้ = ค่าเริ่มต้น; ค่าที่แก้แล้วเก็บในตาราง AppLimit (src/lib/limitService.ts)
 * - min/max กันกรอกผิด (เช่น 0 = ปิดระบบโดยไม่ตั้งใจ) และกันค่าที่หนักเกินกว่า serverless/DB Free plan รับไหว
 * - rate: นับต่อ "subject" (ผู้ใช้ / IP / บัญชี LINE) ในช่วงเวลา window แบบ fixed window
 */
export type RateSubject = "user" | "ip" | "line";

type Base = { key: string; label: string; description: string; default: number; min: number; max: number };
export type RateLimitDef = Base & {
  kind: "rate";
  subject: RateSubject;
  window: { default: number; min: number; max: number }; // วินาที
};
export type QuotaDef = Base & { kind: "quota"; unit: string };
export type LimitDef = RateLimitDef | QuotaDef;

const MIN = 60;
const HOUR = 3600;
const DAY = 86400;

export const RATE_LIMITS = {
  mail_send: { key: "rate.mail_send", kind: "rate", subject: "user", label: "Send email", description: "Emails sent from the app with the user's Gmail", default: 20, min: 1, max: 500, window: { default: HOUR, min: MIN, max: DAY } },
  chat_send: { key: "rate.chat_send", kind: "rate", subject: "user", label: "Google Chat messages", description: "Messages sent and spaces created in Google Chat", default: 30, min: 1, max: 500, window: { default: 10 * MIN, min: MIN, max: DAY } },
  issue_create: { key: "rate.issue_create", kind: "rate", subject: "user", label: "Report issues", description: "New issues from the web and LINE (each one can push LINE messages)", default: 20, min: 1, max: 500, window: { default: HOUR, min: MIN, max: DAY } },
  task_comment: { key: "rate.task_comment", kind: "rate", subject: "user", label: "Task comments", description: "Comments on tasks (mentions send notifications)", default: 60, min: 1, max: 1000, window: { default: 10 * MIN, min: MIN, max: DAY } },
  activity_export: { key: "rate.activity_export", kind: "rate", subject: "user", label: "Export activity log", description: "Activity log exports (heavy database reads)", default: 10, min: 1, max: 200, window: { default: 10 * MIN, min: MIN, max: DAY } },
  project_import: { key: "rate.project_import", kind: "rate", subject: "user", label: "Import projects", description: "Project imports from a sheet", default: 5, min: 1, max: 100, window: { default: 10 * MIN, min: MIN, max: DAY } },
  line_link: { key: "rate.line_link", kind: "rate", subject: "user", label: "Start LINE linking", description: "New LINE link codes and LINE Login starts", default: 10, min: 1, max: 200, window: { default: 10 * MIN, min: MIN, max: DAY } },
  line_oauth_callback: { key: "rate.line_oauth_callback", kind: "rate", subject: "ip", label: "LINE Login callback", description: "LINE Login returns per IP address (before sign-in)", default: 30, min: 1, max: 1000, window: { default: 10 * MIN, min: MIN, max: DAY } },
  line_webhook: { key: "rate.line_webhook", kind: "rate", subject: "line", label: "LINE messages to the bot", description: "Messages and button presses per LINE account", default: 60, min: 1, max: 1000, window: { default: MIN, min: MIN, max: HOUR } },
  search: { key: "rate.search", kind: "rate", subject: "user", label: "Search", description: "Global search and people search", default: 120, min: 10, max: 5000, window: { default: MIN, min: MIN, max: HOUR } },
} as const satisfies Record<string, RateLimitDef>;

export const QUOTAS = {
  line_contact_daily: { key: "quota.line_contact_daily", kind: "quota", unit: "messages / 24 h", label: "LINE “Contact admin”", description: "Messages one LINE account can forward to the admin in 24 hours", default: 3, min: 1, max: 50 },
  line_urgent_reserve_pct: { key: "quota.line_urgent_reserve_pct", kind: "quota", unit: "%", label: "LINE push reserve for urgent", description: "Share of the monthly LINE push quota kept for “machine stopped” alerts", default: 20, min: 0, max: 90 },
  saved_views_private: { key: "quota.saved_views_private", kind: "quota", unit: "views", label: "Private saved views", description: "Saved views one person can keep", default: 30, min: 1, max: 200 },
  saved_views_org: { key: "quota.saved_views_org", kind: "quota", unit: "views", label: "Organization saved views", description: "Saved views shared with everyone", default: 50, min: 1, max: 500 },
  mail_max_recipients: { key: "quota.mail_max_recipients", kind: "quota", unit: "recipients", label: "Recipients per email", description: "To + Cc + Bcc in one email", default: 30, min: 1, max: 100 },
  project_import_rows: { key: "quota.project_import_rows", kind: "quota", unit: "rows", label: "Rows per project import", description: "Rows read from one import", default: 500, min: 10, max: 2000 },
  activity_export_rows: { key: "quota.activity_export_rows", kind: "quota", unit: "rows", label: "Rows per activity export", description: "Rows in one activity log export", default: 10_000, min: 100, max: 50_000 },
  template_tasks: { key: "quota.template_tasks", kind: "quota", unit: "tasks", label: "Tasks per template", description: "Main tasks and subtasks together in one project template", default: 400, min: 10, max: 1000 },
} as const satisfies Record<string, QuotaDef>;

export type RateLimitName = keyof typeof RATE_LIMITS;
export type QuotaName = keyof typeof QUOTAS;

export const LIMIT_DEFS: readonly LimitDef[] = [...Object.values(RATE_LIMITS), ...Object.values(QUOTAS)];
export const LIMIT_BY_KEY: ReadonlyMap<string, LimitDef> = new Map(LIMIT_DEFS.map((d) => [d.key, d]));

/** เพดานสูงสุดที่ระบบรับได้ (ใช้ใน Zod ที่ต้องเป็นค่าคงที่) — ค่าจริงที่ใช้ตรวจมาจาก limitService */
export const QUOTA_HARD_MAX = Object.fromEntries(Object.entries(QUOTAS).map(([k, d]) => [k, d.max])) as Record<QuotaName, number>;

export const LIMIT_REASON_MAX = 500;
/** ค่าที่แก้มีผลกับทุก instance ภายในเวลานี้ */
export const LIMIT_CACHE_TTL_MS = 60_000;

/** DTO หน้า Settings › Limits */
export type LimitRowDto = {
  key: string;
  kind: "rate" | "quota";
  label: string;
  description: string;
  unit: string | null;
  subject: RateSubject | null;
  value: number;
  default: number;
  min: number;
  max: number;
  window_sec: number | null;
  window_default: number | null;
  window_min: number | null;
  window_max: number | null;
  overridden: boolean;
  updated_at: string | null;
  updated_by_name: string | null;
};
