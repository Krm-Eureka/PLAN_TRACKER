import { prisma } from "@/lib/prisma";
import { v7 as uuidv7 } from "uuid";
import type { Prisma } from "@prisma/client";
import { normalizeAuditDetails, sameValue } from "@/utils/auditDiff";
import { maskSensitive, maskString } from "@/utils/sensitive";

/**
 * Activity Log / Audit Trail
 *
 * - เขียนได้อย่างเดียว (append-only): ไม่มี API แก้/ลบรายรายการ — DB มี trigger กันไว้อีกชั้น
 *   ลบได้เฉพาะ cron retention (ACTIVITY_LOG_RETENTION_DAYS, ขั้นต่ำ 30 วัน)
 * - details เก็บรูปแบบ v2: { v: 2, before, after, changed_fields, reason, meta } (ดู src/utils/auditDiff.ts)
 *   ผู้เรียกแบบเดิมที่ส่ง { field: {from,to} } ยังใช้ได้ — ถูกแปลงให้อัตโนมัติ
 * - ทุกค่าผ่าน maskSensitive ก่อนลง DB (ห้ามมี token / password / cookie / secret)
 */

import { LOG_ENTITIES, LOG_SOURCES, type LogEntity, type LogSource } from "@/constants/audit";
export { LOG_ENTITIES, LOG_SOURCES, type LogEntity, type LogSource };

export interface ActivityLog {
  action: string;
  project_id: string;
  project_name: string;
  user_name: string;
  user_email: string;
  actor_id?: string | null;
  entity_type?: LogEntity;
  entity_id?: string | null;
  details?: Record<string, unknown> | null;
  /** เหตุผลของการเปลี่ยนแปลงสำคัญ (เช่น ปรับโครงสร้าง/สิทธิ์, re-baseline, ระงับ LINE, ลบ/ยกเลิก) */
  reason?: string | null;
  source?: LogSource;
}

/** details ที่จะบันทึกจริง: แปลงเป็น v2 + ปิดบังข้อมูลลับ */
export function prepareLogDetails(
  details: Record<string, unknown> | null | undefined,
  reason?: string | null
): Prisma.InputJsonValue | undefined {
  const normalized = normalizeAuditDetails(details, reason);
  if (!normalized) return undefined;
  return maskSensitive(normalized) as Prisma.InputJsonValue;
}

/**
 * Logs an activity to the Prisma Log table. Never throws — logging must not break the action.
 */
export async function logActivity(_token: string, log: ActivityLog) {
  try {
    await prisma.log.create({
      data: {
        id: uuidv7(),
        action: log.action,
        project_id: log.project_id || null,
        project_name: log.project_name ? maskString(log.project_name).slice(0, 300) : null,
        user_name: log.user_name,
        user_email: log.user_email,
        actor_id: log.actor_id || null,
        entity_type: log.entity_type || null,
        entity_id: log.entity_id || null,
        details: prepareLogDetails(log.details, log.reason),
        source: log.source || "WEB",
      },
    });
  } catch (error) {
    console.error("Failed to log activity:", error);
  }
}

type Actor = { id?: string | null; email: string; name_en?: string; name_th?: string; token?: string } | null;

/**
 * Shorthand for the activity log: fills who did it from the session context.
 *   await audit(ctx, { action: "UPDATE TASK", entity_type: "task", entity_id: id, project_id, label: "26M001 · Wiring", details, reason })
 */
export async function audit(
  actor: Actor,
  e: {
    action: string;
    entity_type: LogEntity;
    entity_id?: string | null;
    project_id?: string | null;
    /** shown in the log's "subject" column, e.g. "26M001 · Wiring" (stored in Log.project_name) */
    label?: string | null;
    details?: Record<string, unknown> | null;
    reason?: string | null;
    source?: LogSource;
  }
) {
  await logActivity(actor?.token || "", {
    action: e.action,
    project_id: e.project_id || "",
    project_name: e.label || "",
    user_name: actor ? actor.name_en || actor.name_th || actor.email : "System",
    user_email: actor?.email || "",
    actor_id: actor?.id || null,
    entity_type: e.entity_type,
    entity_id: e.entity_id || null,
    details: e.details || null,
    reason: e.reason ?? null,
    source: e.source || (actor ? "WEB" : "SYSTEM"),
  });
}

/** Fields that changed between two plain objects (for "before → after" details). */
export function changedFields(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  keys: string[]
): Record<string, { from: unknown; to: unknown }> {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  for (const k of keys) {
    if (!(k in after) || after[k] === undefined) continue;
    const a = before[k] ?? null;
    const b = after[k] ?? null;
    if (!sameValue(a, b)) out[k] = { from: a, to: b };
  }
  return out;
}
