/**
 * ค่าคงที่ของ Audit Trail — ใช้ร่วมกันทั้ง server (logger/service) และหน้าเว็บ (ตัวกรอง)
 */

export const LOG_ENTITIES = ["project", "task", "issue", "plan", "user", "role", "customer", "department", "saved_view", "template", "line", "auth", "system"] as const;
export type LogEntity = (typeof LOG_ENTITIES)[number];

export const LOG_SOURCES = ["WEB", "LINE", "SYSTEM"] as const;
export type LogSource = (typeof LOG_SOURCES)[number];

/** ข้อมูลฝั่งผู้ดูแลระบบ — ไม่แสดงใน "ประวัติการแก้ไข" ของโปรเจกต์/งาน/Issue */
export const ADMIN_ONLY_ENTITIES: readonly LogEntity[] = ["auth", "role", "user", "line", "system"];

/** ประเภทที่เปิดดูประวัติรายรายการได้ (GET /api/audit/[entityType]/[entityId]) */
export const HISTORY_ENTITY_TYPES = ["project", "task", "issue"] as const;
export type HistoryEntityType = (typeof HISTORY_ENTITY_TYPES)[number];

/** Live tail ดึงข้อมูลใหม่ทุกกี่ ms (Vercel Hobby: ประหยัดโควตา invocation) */
export const LIVE_TAIL_INTERVAL_MS = 10_000;

/** export ได้สูงสุดกี่แถวต่อครั้ง */
export const AUDIT_EXPORT_MAX_ROWS = 10_000;
