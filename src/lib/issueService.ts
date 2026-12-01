import { normalizeIssueType } from "@/constants/issueTypes";
import { phaseTagsOf } from "@/constants/phaseTags";
import { taskTypeOf } from "@/constants/taskTypes";
import { projectCodeKey } from "@/utils/projectCode";
import crypto from "crypto";
import { v7 as uuidv7 } from "uuid";
import { prisma } from "@/lib/prisma";
import { logActivity } from "@/lib/logger";
import { notifyNewIssue } from "@/lib/issueNotifyJob";
import { canEditProject, type SessionContext } from "@/lib/permissions";
import { isCancelStatus } from "@/constants/status";
import {
  ISSUE_STATUSES,
  MAX_ISSUE_DESCRIPTION_LENGTH,
  type IssueStatus,
} from "@/constants/issues";

export { ISSUE_STATUSES, MAX_ISSUE_DESCRIPTION_LENGTH, type IssueStatus };

/** ความรุนแรงของปัญหา: stop = เครื่องหยุด (แจ้งหัวหน้าทาง LINE ทันที), impact = กระทบการผลิต, normal = ทั่วไป */
export const ISSUE_SEVERITIES = ["normal", "impact", "stop"] as const;
export type IssueSeverity = (typeof ISSUE_SEVERITIES)[number];
export function normalizeIssueSeverity(input: unknown): IssueSeverity {
  const s = String(input || "").trim().toLowerCase();
  if (["stop", "down", "หยุด", "เครื่องหยุด"].includes(s)) return "stop";
  if (["impact", "high", "กระทบ", "กระทบการผลิต"].includes(s)) return "impact";
  return "normal";
}

export function normalizeIssueStatus(input: string): IssueStatus | null {
  const s = input.trim().toLowerCase();
  if (!s) return null;
  if (s === "open" || s === "new") return "Open";
  if (s === "in progress" || s === "in_progress" || s === "progress" || s === "doing") {
    return "In Progress";
  }
  if (s === "resolved" || s === "done" || s === "fixed") return "Resolved";
  if (s === "closed" || s === "close") return "Closed";
  return null;
}

/** "DD, PR" (phase tags) or the task type key */
export function activityTypeOf(customData: unknown): string | null {
  const tags = phaseTagsOf(customData);
  if (tags.length) return tags.join(", ");
  return taskTypeOf(customData);
}

function generateIssueCode(): string {
  const now = new Date();
  const yy = String(now.getUTCFullYear()).slice(-2);
  const mm = String(now.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(now.getUTCDate()).padStart(2, "0");
  const suffix = crypto.randomBytes(2).toString("hex").toUpperCase();
  return `ISS-${yy}${mm}${dd}-${suffix}`;
}

export type CreateIssueResult =
  | {
      ok: true;
      deduplicated: boolean;
      issue: {
        id: string;
        issue_code: string;
        project_id: string;
        project_code: string;
        project_name: string;
        reporter_name: string;
        description: string;
        status: string;
        source: string;
        created_at: Date;
      };
    }
  | {
      ok: false;
      status: 400 | 403 | 404;
      message: string;
    };

/**
 * Logs a project issue separately from Tasks so Master Plan dates and task
 * progress remain untouched.
 */
export async function createProjectIssue(params: {
  ctx: SessionContext;
  projectIdOrCode: string;
  description: string;
  source: "LINE" | "WEB";
  lineMessageId?: string;
  severity?: IssueSeverity;
  reporterLineId?: string | null;
  issueType?: string | null;
  estimatedDelayDays?: number | null;
  taskId?: string | null;
}): Promise<CreateIssueResult> {
  const cleanDescription = params.description.trim();
  if (!cleanDescription) {
    return { ok: false, status: 400, message: "Issue description is required" };
  }
  if (cleanDescription.length > MAX_ISSUE_DESCRIPTION_LENGTH) {
    return {
      ok: false,
      status: 400,
      message: `Issue description must not exceed ${MAX_ISSUE_DESCRIPTION_LENGTH} characters`,
    };
  }

  if (params.lineMessageId) {
    const existing = await prisma.projectIssue.findUnique({
      where: { line_message_id: params.lineMessageId },
      include: { project: true },
    });
    if (existing) {
      return {
        ok: true,
        deduplicated: true,
        issue: {
          id: existing.id,
          issue_code: existing.issue_code,
          project_id: existing.project_id,
          project_code: existing.project.project_code,
          project_name: existing.project.project_name,
          reporter_name: existing.reporter_name,
          description: existing.description,
          status: existing.status,
          source: existing.source,
          created_at: existing.created_at,
        },
      };
    }
  }

  const key = params.projectIdOrCode.trim();
  let project = await prisma.project.findFirst({
    where: {
      OR: [
        { id: key },
        { project_code: { equals: key, mode: "insensitive" } },
      ],
    },
  });
  // Typed variants such as "26La0000004" or "26-LA004"
  if (!project) {
    const wanted = projectCodeKey(key);
    const candidates = await prisma.project.findMany({ select: { id: true, project_code: true } });
    const hit = candidates.find((c) => projectCodeKey(c.project_code) === wanted);
    if (hit) project = await prisma.project.findUnique({ where: { id: hit.id } });
  }

  if (!project) {
    return { ok: false, status: 404, message: `Project '${key}' not found` };
  }

  // แจ้งปัญหาข้ามแผนกได้ทุกโปรเจกต์ ยกเว้นที่ยกเลิกแล้ว / โปรเจกต์ระบบ (NONE)
  if (project.project_code === "NONE" || isCancelStatus(project.status)) {
    return { ok: false, status: 400, message: "This project does not accept issues." };
  }

  const reporterName =
    params.ctx.name_th || params.ctx.name_en || params.ctx.email;

  // Activity: งานในโปรเจกต์นี้เท่านั้น; เก็บประเภทงาน/tag ตอนแจ้งไว้เป็น Activity Type
  const activity = params.taskId
    ? await prisma.task.findFirst({ where: { id: params.taskId, project_id: project.id }, select: { id: true, custom_data: true } })
    : null;
  const activityType = activity ? activityTypeOf(activity.custom_data) : null;

  const created = await prisma.projectIssue.create({
    data: {
      id: uuidv7(),
      issue_code: generateIssueCode(),
      project_id: project.id,
      reported_by_id: params.ctx.id || null,
      reporter_name: reporterName,
      description: cleanDescription,
      status: "Open",
      source: params.source,
      severity: params.severity || "normal",
      line_message_id: params.lineMessageId || null,
      reporter_line_id: params.reporterLineId || null,
      issue_type: normalizeIssueType(params.issueType),
      estimated_delay_days: params.estimatedDelayDays ?? null,
      task_id: activity?.id ?? null,
      activity_type: activityType,
    },
  });

  // แจ้งหัวหน้าในกระดิ่งเว็บ (+ LINE ทันทีถ้าเครื่องหยุด) — ไม่ให้การแจ้งเตือนทำให้การบันทึกล้ม
  await notifyNewIssue({
    id: created.id,
    issue_code: created.issue_code,
    project_id: project.id,
    project_code: project.project_code,
    description: created.description,
    severity: created.severity,
    reporter_id: params.ctx.id || null,
    reporter_name: reporterName,
  }).catch(() => undefined);

  await logActivity(params.ctx.token, {
    action: `CREATE ISSUE (${params.source})`,
    project_id: project.id,
    project_name: `${project.project_code} · ${created.issue_code}`,
    user_name: reporterName,
    user_email: params.ctx.email,
  });

  return {
    ok: true,
    deduplicated: false,
    issue: {
      id: created.id,
      issue_code: created.issue_code,
      project_id: project.id,
      project_code: project.project_code,
      project_name: project.project_name,
      reporter_name: created.reporter_name,
      description: created.description,
      status: created.status,
      source: created.source,
      created_at: created.created_at,
    },
  };
}

export type UpdateIssueStatusResult =
  | {
      ok: true;
      issue: {
        id: string;
        issue_code: string;
        project_id: string;
        project_code: string;
        project_name: string;
        status: string;
        resolved_at: Date | null;
      };
    }
  | {
      ok: false;
      status: 400 | 403 | 404;
      message: string;
    };

export async function updateProjectIssueStatus(params: {
  ctx: SessionContext;
  issueIdOrCode: string;
  newStatus: string;
  resolutionNote?: string;
}): Promise<UpdateIssueStatusResult> {
  const normalized = normalizeIssueStatus(params.newStatus);
  if (!normalized) {
    return { ok: false, status: 400, message: "Invalid issue status" };
  }

  const key = params.issueIdOrCode.trim();
  const found = await prisma.projectIssue.findFirst({
    where: {
      OR: [{ id: key }, { issue_code: { equals: key, mode: "insensitive" } }],
    },
    include: { project: true },
  });

  if (!found) {
    return { ok: false, status: 404, message: "Issue not found" };
  }

  // เปลี่ยนสถานะได้เฉพาะคนแจ้ง หรือผู้ที่มีสิทธิ์แก้ไขโปรเจกต์นี้
  const isReporter = Boolean(
    params.ctx.id && found.reported_by_id && found.reported_by_id === params.ctx.id
  );
  if (!isReporter && !(await canEditProject(params.ctx, found.project))) {
    return {
      ok: false,
      status: 403,
      message: "Forbidden: Only the reporter or project editors can change issue status.",
    };
  }

  const isResolved = normalized === "Resolved" || normalized === "Closed";
  const updated = await prisma.projectIssue.update({
    where: { id: found.id },
    data: {
      status: normalized,
      resolved_at: isResolved ? found.resolved_at ?? new Date() : null,
      // เวลารับเรื่องครั้งแรก (ใช้วัดเวลาตอบสนอง) ไม่ถูกล้างแม้เปิดกลับ
      acknowledged_at:
        found.acknowledged_at ?? (normalized !== "Open" ? new Date() : null),
      ...(params.resolutionNote !== undefined
        ? { resolution_note: params.resolutionNote.trim().slice(0, 2000) || null }
        : {}),
    },
  });

  await logActivity(params.ctx.token, {
    action: "UPDATE ISSUE STATUS",
    project_id: found.project_id,
    project_name: `${found.issue_code} -> ${normalized}`,
    user_name: params.ctx.name_en || params.ctx.name_th || params.ctx.email,
    user_email: params.ctx.email,
  });

  return {
    ok: true,
    issue: {
      id: updated.id,
      issue_code: updated.issue_code,
      project_id: found.project_id,
      project_code: found.project.project_code,
      project_name: found.project.project_name,
      status: updated.status,
      resolved_at: updated.resolved_at,
    },
  };
}

/** แก้ Issue Type / ประเมินล่าช้า / Activity (เฉพาะผู้แจ้งหรือผู้แก้โปรเจกต์ได้) */
export async function updateProjectIssueDetails(params: {
  ctx: SessionContext;
  issueIdOrCode: string;
  issueType?: string | null;
  estimatedDelayDays?: number | null;
  taskId?: string | null;
  resolutionNote?: string;
}): Promise<{ ok: true } | { ok: false; status: number; message: string }> {
  const key = params.issueIdOrCode.trim();
  const found = await prisma.projectIssue.findFirst({
    where: { OR: [{ id: key }, { issue_code: { equals: key, mode: "insensitive" } }] },
    include: { project: true },
  });
  if (!found) return { ok: false, status: 404, message: "Issue not found" };
  const isReporter = Boolean(params.ctx.id && found.reported_by_id === params.ctx.id);
  if (!isReporter && !(await canEditProject(params.ctx, found.project))) {
    return { ok: false, status: 403, message: "Forbidden: Only the reporter or project editors can edit this issue." };
  }
  const data: Record<string, unknown> = {};
  if (params.issueType !== undefined) data.issue_type = normalizeIssueType(params.issueType);
  if (params.estimatedDelayDays !== undefined) data.estimated_delay_days = params.estimatedDelayDays;
  if (params.resolutionNote !== undefined) data.resolution_note = params.resolutionNote.trim().slice(0, 2000) || null;
  if (params.taskId !== undefined) {
    if (params.taskId === null || params.taskId === "") {
      data.task_id = null;
      data.activity_type = null;
    } else {
      const t = await prisma.task.findFirst({ where: { id: params.taskId, project_id: found.project_id }, select: { id: true, custom_data: true } });
      if (!t) return { ok: false, status: 400, message: "Activity must be a task of this project" };
      data.task_id = t.id;
      data.activity_type = activityTypeOf(t.custom_data);
    }
  }
  await prisma.projectIssue.update({ where: { id: found.id }, data });
  return { ok: true };
}
