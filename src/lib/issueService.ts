import { normalizeIssueType } from "@/constants/issueTypes";
import { phaseTagsOf } from "@/constants/phaseTags";
import { taskTypeOf } from "@/constants/taskTypes";
import { projectCodeKey } from "@/utils/projectCode";
import crypto from "crypto";
import { v7 as uuidv7 } from "uuid";
import { prisma } from "@/lib/prisma";
import { audit, type LogSource } from "@/lib/logger";
import { notifyNewIssue } from "@/lib/issueNotifyJob";
import { canEditProject, isActiveContext, type SessionContext } from "@/lib/permissions";
import { isCancelStatus } from "@/constants/status";
import { isActiveAccount } from "@/lib/roles";
import { uniqueViolationField } from "@/lib/apiError";
import { checkRateLimit } from "@/lib/limitService";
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

/**
 * ผู้แจ้งแก้/ปิดปัญหาของตัวเองได้ — เฉพาะเมื่อบัญชียังใช้งานได้
 * (คนที่ถูกลดเป็น pending ต้องไม่ใช้สิทธิ์ "ผู้แจ้ง" เลี่ยงการตรวจ role)
 */
export function isActiveReporter(ctx: SessionContext, reportedById: string | null | undefined): boolean {
  return Boolean(reportedById) && reportedById === ctx.id && isActiveAccount(ctx.id, ctx.role_system);
}

/** ฟิลด์ที่ชนเมื่อเกิด unique violation (P2002); null = ไม่ใช่ error ประเภทนี้ */
const uniqueViolationTarget = uniqueViolationField;

async function findIssueByLineMessage(lineMessageId: string): Promise<CreateIssueResult | null> {
  const existing = await prisma.projectIssue.findUnique({
    where: { line_message_id: lineMessageId },
    include: { project: true },
  });
  if (!existing) return null;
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
    }
  | {
      ok: false;
      status: 429;
      message: string;
      retry_after_sec: number;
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
  // บัญชี pending / ไม่มีในระบบ / role ถูกลด แจ้งปัญหาไม่ได้ (ทั้งเว็บและ LINE)
  if (!isActiveContext(params.ctx)) return { ok: false, status: 403, message: "Forbidden" };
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
    const existing = await findIssueByLineMessage(params.lineMessageId);
    if (existing) return existing;
  }

  // เพดานการแจ้งปัญหา (เว็บ + LINE รวมกัน, ต่อคน) — LINE ส่งซ้ำ (messageId เดิม) ไม่นับ เพราะคืนผลเดิมไปแล้วด้านบน
  const rl = await checkRateLimit("issue_create", params.ctx.id);
  if (!rl.ok) {
    return { ok: false, status: 429, message: "Too many issues reported. Please try again later.", retry_after_sec: rl.retry_after_sec };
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

  const buildData = () => ({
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
  });

  // unique ชน: line_message_id = LINE ส่ง event ซ้ำพร้อมกัน → คืนรายการเดิม
  //            issue_code      = รหัสสุ่มซ้ำกับของวันเดียวกัน → สุ่มใหม่ (สูงสุด 3 ครั้ง)
  let created: Awaited<ReturnType<typeof prisma.projectIssue.create>> | null = null;
  for (let attempt = 0; attempt < 3 && !created; attempt++) {
    try {
      created = await prisma.projectIssue.create({ data: buildData() });
    } catch (e) {
      const target = uniqueViolationTarget(e);
      if (target === null) throw e;
      if (params.lineMessageId && target.includes("line_message_id")) {
        const existing = await findIssueByLineMessage(params.lineMessageId);
        if (existing) return existing;
      }
      if (!target.includes("issue_code") || attempt === 2) throw e;
    }
  }
  if (!created) throw new Error("Failed to create issue");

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

  await audit(params.ctx, {
    action: "CREATE ISSUE",
    entity_type: "issue",
    entity_id: created.id,
    project_id: project.id,
    label: `${project.project_code} · ${created.issue_code}`,
    details: { severity: created.severity, issue_type: created.issue_type, description: created.description },
    source: params.source,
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
  /** ผู้แจ้งยกเลิกเพราะแจ้งผิด: ปิดโดยไม่นับว่า "แก้ไขแล้ว" (ไม่บันทึก resolved_at) */
  cancelled?: boolean;
  /** ช่องทางที่สั่ง (Activity Log) */
  source?: LogSource;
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

  // ผู้แก้โปรเจกต์: เปลี่ยนได้ทุกสถานะ
  // ผู้แจ้งที่ไม่มีสิทธิ์แก้โปรเจกต์: ปิด (ยกเลิก) issue ของตัวเองได้อย่างเดียว
  //   — กันการกด In Progress เองแล้ว acknowledged_at ดูเหมือนทีมรับเรื่อง / กด Resolved ปิดเองก่อนแก้จริง
  const canEdit = await canEditProject(params.ctx, found.project);
  const isReporter = isActiveReporter(params.ctx, found.reported_by_id);
  if (!canEdit) {
    if (!isReporter) {
      return {
        ok: false,
        status: 403,
        message: "Forbidden: Only the reporter or project editors can change issue status.",
      };
    }
    if (normalized !== "Closed" || found.status === "Resolved" || found.status === "Closed") {
      return {
        ok: false,
        status: 403,
        message: "ผู้แจ้งยกเลิก (ปิด) ปัญหาที่ตัวเองแจ้งได้เท่านั้น การรับเรื่อง/ปิดงานแก้ไขให้ทีมโปรเจกต์เปลี่ยนสถานะ",
      };
    }
  }
  // ผู้แจ้งปิดเอง (ไม่มีสิทธิ์แก้โปรเจกต์) = ยกเลิก
  const cancelled = Boolean(params.cancelled) || (!canEdit && normalized === "Closed");

  // สถานะเดิม และไม่มีหมายเหตุใหม่ → ไม่เขียน/ไม่บันทึก log ซ้ำ (เช่น กดปุ่มซ้ำตอนเน็ตช้า)
  const noteChanged =
    params.resolutionNote !== undefined &&
    (params.resolutionNote.trim().slice(0, 2000) || null) !== (found.resolution_note || null);
  if (normalized === found.status && !noteChanged) {
    return {
      ok: true,
      issue: {
        id: found.id,
        issue_code: found.issue_code,
        project_id: found.project_id,
        project_code: found.project.project_code,
        project_name: found.project.project_name,
        status: found.status,
        resolved_at: found.resolved_at,
      },
    };
  }

  const isResolved = (normalized === "Resolved" || normalized === "Closed") && !cancelled;
  const updated = await prisma.projectIssue.update({
    where: { id: found.id },
    data: {
      status: normalized,
      // ยกเลิก (แจ้งผิด) ไม่นับเป็น "แก้ไขแล้ว" → ไม่เข้าสรุป "แก้แล้ววันนี้" และ KPI เวลาแก้ไข
      resolved_at: isResolved ? found.resolved_at ?? new Date() : null,
      // เวลารับเรื่องครั้งแรก (ใช้วัดเวลาตอบสนอง) ไม่ถูกล้างแม้เปิดกลับ; บันทึกเฉพาะเมื่อทีมโปรเจกต์รับเรื่อง
      acknowledged_at:
        found.acknowledged_at ?? (normalized !== "Open" && canEdit && !cancelled ? new Date() : null),
      ...(params.resolutionNote !== undefined
        ? { resolution_note: params.resolutionNote.trim().slice(0, 2000) || null }
        : {}),
    },
  });

  await audit(params.ctx, {
    action: cancelled ? "CANCEL ISSUE" : "UPDATE ISSUE STATUS",
    entity_type: "issue",
    entity_id: found.id,
    project_id: found.project_id,
    label: `${found.project.project_code} · ${found.issue_code}`,
    details: {
      status: { from: found.status, to: normalized },
      ...(noteChanged ? { resolution_note: { from: found.resolution_note, to: params.resolutionNote } } : {}),
    },
    source: params.source || "WEB",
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
  const isReporter = isActiveReporter(params.ctx, found.reported_by_id);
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
