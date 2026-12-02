import { prisma } from "@/lib/prisma";
import { v7 as uuidv7 } from "uuid";
import type { Prisma } from "@prisma/client";

export type LogEntity = "project" | "task" | "issue" | "plan" | "user" | "role" | "customer" | "line" | "auth" | "system";
export type LogSource = "WEB" | "LINE" | "SYSTEM";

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
  source?: LogSource;
}

/** Keep logged details small: drop empty values, cap long strings. */
function compact(details: Record<string, unknown> | null | undefined): Prisma.InputJsonValue | undefined {
  if (!details) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(details)) {
    if (v === undefined) continue;
    out[k] = typeof v === "string" && v.length > 500 ? v.slice(0, 500) + "…" : v;
  }
  return Object.keys(out).length ? (out as Prisma.InputJsonValue) : undefined;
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
        project_name: log.project_name || null,
        user_name: log.user_name,
        user_email: log.user_email,
        actor_id: log.actor_id || null,
        entity_type: log.entity_type || null,
        entity_id: log.entity_id || null,
        details: compact(log.details),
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
 *   await audit(ctx, { action: "UPDATE TASK", entity_type: "task", entity_id: id, project_id, label: "26M001 · Wiring", details })
 */
export async function audit(
  actor: Actor,
  e: {
    action: string;
    entity_type: LogEntity;
    entity_id?: string | null;
    project_id?: string | null;
    /** shown in the log's "subject" column, e.g. "26M001 · Wiring" */
    label?: string | null;
    details?: Record<string, unknown> | null;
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
    if (JSON.stringify(a) !== JSON.stringify(b)) out[k] = { from: a, to: b };
  }
  return out;
}
