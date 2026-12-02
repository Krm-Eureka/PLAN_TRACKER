import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  canViewAuditTrail,
  canViewProject,
  canViewTask,
  getProjectAccess,
  isActiveContext,
  type SessionContext,
} from "@/lib/permissions";
import { ADMIN_ONLY_ENTITIES, AUDIT_EXPORT_MAX_ROWS, type HistoryEntityType } from "@/constants/audit";
import { bangkokDayBoundary } from "@/utils/date";
import { decodeCursor, encodeCursor, newerThan, olderThan, type TimeCursor } from "@/utils/cursor";
import { maskSensitive } from "@/utils/sensitive";

/**
 * Audit Trail — อ่านอย่างเดียว (การเขียนอยู่ที่ src/lib/logger.ts)
 * ทุกรายการเรียงใหม่ → เก่า ด้วย (created_at DESC, id DESC) และแบ่งหน้าแบบ keyset cursor
 */

export type AuditFilters = {
  from?: string; // YYYY-MM-DD เวลาไทย
  to?: string;
  actor?: string;
  action?: string;
  entity?: string;
  source?: string;
  project?: string;
  q?: string;
};

export type AuditRow = {
  id: string;
  created_at: string;
  action: string | null;
  project_id: string | null;
  project_name: string | null;
  user_name: string | null;
  user_email: string | null;
  actor_id: string | null;
  entity_type: string | null;
  entity_id: string | null;
  details: unknown;
  source: string | null;
};

export type AuditPage = { data: AuditRow[]; nextCursor: string | null };

const ORDER: Prisma.LogOrderByWithRelationInput[] = [{ created_at: "desc" }, { id: "desc" }];

/** ตัวกรอง → เงื่อนไข Prisma (pure) */
export function buildAuditWhere(f: AuditFilters): Prisma.LogWhereInput {
  const from = f.from ? bangkokDayBoundary(f.from) : null;
  const to = f.to ? bangkokDayBoundary(f.to, true) : null;
  const like = (v: string) => ({ contains: v, mode: "insensitive" as const });
  const and: Prisma.LogWhereInput[] = [];
  if (from || to) and.push({ created_at: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } });
  if (f.actor) and.push({ actor_id: f.actor });
  if (f.action) and.push({ action: f.action });
  if (f.entity) and.push({ entity_type: f.entity });
  if (f.source) and.push({ source: f.source });
  if (f.project) and.push({ project_id: f.project });
  if (f.q) {
    and.push({ OR: [{ action: like(f.q) }, { project_name: like(f.q) }, { user_name: like(f.q) }, { user_email: like(f.q) }] });
  }
  return and.length ? { AND: and } : {};
}

type LogRecord = Awaited<ReturnType<typeof prisma.log.findMany>>[number];

/** แถว DB → DTO; ปิดบังข้อมูลลับซ้ำอีกรอบ (แถวเก่าก่อนมีการ mask) */
export function toAuditRow(r: LogRecord): AuditRow {
  return {
    id: r.id,
    created_at: r.created_at.toISOString(),
    action: r.action,
    project_id: r.project_id,
    project_name: r.project_name,
    user_name: r.user_name,
    user_email: r.user_email,
    actor_id: r.actor_id,
    entity_type: r.entity_type,
    entity_id: r.entity_id,
    details: r.details == null ? null : maskSensitive(r.details),
    source: r.source,
  };
}

async function pageOf(where: Prisma.LogWhereInput, cursorRaw: string | undefined, limit: number): Promise<AuditPage> {
  const cursor = decodeCursor(cursorRaw);
  const rows = await prisma.log.findMany({
    where: cursor ? { AND: [where, olderThan(cursor)] } : where,
    orderBy: ORDER,
    take: limit + 1,
  });
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  return { data: page.map(toAuditRow), nextCursor: hasMore ? encodeCursor(page[page.length - 1]) : null };
}

/**
 * cursor เริ่มต้นของ live tail = แถวใหม่สุดที่หน้าเว็บมี (ไม่มีแถว → เวลาปัจจุบัน)
 * id "0" น้อยกว่า UUIDv7 ทุกตัว จึงไม่พลาดแถวที่เกิดในมิลลิวินาทีเดียวกัน
 */
export function headCursorOf(rows: { created_at: string; id: string }[], now: Date = new Date()): string {
  return rows.length ? encodeCursor(rows[0]) : encodeCursor({ created_at: now, id: "0" });
}

/** รายการ Audit Trail ทั้งระบบ (ผู้เรียกต้องผ่าน requireAuditViewer แล้ว) */
export async function listAuditLogs(
  filters: AuditFilters,
  opts: { cursor?: string; limit: number }
): Promise<AuditPage & { headCursor?: string }> {
  const page = await pageOf(buildAuditWhere(filters), opts.cursor, opts.limit);
  return opts.cursor ? page : { ...page, headCursor: headCursorOf(page.data) };
}

export const TAIL_MAX_ROWS = 100;

/**
 * Live tail: แถวที่ใหม่กว่า since (ใหม่ → เก่า) + cursor ล่าสุดสำหรับรอบถัดไป
 * ถ้ามีมากกว่า TAIL_MAX_ROWS คืน truncated = true (หน้าเว็บควรโหลดใหม่ทั้งหน้า)
 */
export async function tailAuditLogs(
  filters: AuditFilters,
  since: TimeCursor
): Promise<{ data: AuditRow[]; cursor: string; truncated: boolean }> {
  const rows = await prisma.log.findMany({
    where: { AND: [buildAuditWhere(filters), newerThan(since)] },
    orderBy: ORDER,
    take: TAIL_MAX_ROWS + 1,
  });
  const truncated = rows.length > TAIL_MAX_ROWS;
  const page = truncated ? rows.slice(0, TAIL_MAX_ROWS) : rows;
  return {
    data: page.map(toAuditRow),
    cursor: page.length ? encodeCursor(page[0]) : encodeCursor({ created_at: since.t, id: since.id }),
    truncated,
  };
}

/** แถวสำหรับ export (สูงสุด AUDIT_EXPORT_MAX_ROWS) */
export async function exportAuditLogs(filters: AuditFilters): Promise<{ rows: AuditRow[]; truncated: boolean }> {
  const rows = await prisma.log.findMany({ where: buildAuditWhere(filters), orderBy: ORDER, take: AUDIT_EXPORT_MAX_ROWS + 1 });
  const truncated = rows.length > AUDIT_EXPORT_MAX_ROWS;
  return { rows: (truncated ? rows.slice(0, AUDIT_EXPORT_MAX_ROWS) : rows).map(toAuditRow), truncated };
}

// ตัวเลือกในตัวกรอง (action / ผู้ทำ) — cache สั้น ๆ ต่อ instance เพื่อไม่ groupBy ทั้งตารางทุกครั้ง
const FILTER_CACHE_TTL_MS = 60_000;
let filterCache: { at: number; value: AuditFilterOptions } | null = null;

export type AuditFilterOptions = {
  actions: { action: string; count: number }[];
  actors: { id: string; name: string }[];
};

export async function auditFilterOptions(): Promise<AuditFilterOptions> {
  if (filterCache && Date.now() - filterCache.at < FILTER_CACHE_TTL_MS) return filterCache.value;
  const [actions, actors] = await Promise.all([
    prisma.log.groupBy({ by: ["action"], _count: { _all: true }, orderBy: { action: "asc" } }),
    prisma.user.findMany({ select: { id: true, name_en: true, name_th: true, email: true }, orderBy: { name_en: "asc" } }),
  ]);
  const value: AuditFilterOptions = {
    actions: actions.filter((a) => a.action).map((a) => ({ action: a.action as string, count: a._count._all })),
    actors: actors.map((u) => ({ id: u.id, name: u.name_en || u.name_th || u.email })),
  };
  filterCache = { at: Date.now(), value };
  return value;
}

/** ไม่รวมข้อมูลฝั่งผู้ดูแลระบบ (login, สิทธิ์, LINE ...) — entity_type เป็น null (แถวเก่า) ยังแสดง */
const NOT_ADMIN_ONLY: Prisma.LogWhereInput = {
  OR: [{ entity_type: null }, { entity_type: { notIn: [...ADMIN_ONLY_ENTITIES] } }],
};

/**
 * เงื่อนไขประวัติของรายการเดียว (pure)
 *  - project: ทุกอย่างในโปรเจกต์ (project/task/issue/plan) ผ่าน project_id (รวมแถวเก่าที่เก็บรหัสโปรเจกต์)
 *  - task / issue: เฉพาะรายการนั้น
 */
export function historyWhere(type: HistoryEntityType, id: string, projectCode?: string | null): Prisma.LogWhereInput {
  if (type === "project") {
    const ids = projectCode ? [id, projectCode] : [id];
    return {
      AND: [{ OR: [{ project_id: { in: ids } }, { entity_type: "project", entity_id: id }] }, NOT_ADMIN_ONLY],
    };
  }
  return { entity_type: type, entity_id: id };
}

/**
 * ประวัติการแก้ไขของโปรเจกต์/งาน/Issue — คืน null เมื่อไม่มีรายการนี้หรือผู้ใช้มองไม่เห็น (ตอบ 404 ไม่บอกว่ามีอยู่)
 */
export async function entityHistory(
  ctx: SessionContext,
  type: HistoryEntityType,
  id: string,
  opts: { cursor?: string; limit: number }
): Promise<AuditPage | null> {
  if (!isActiveContext(ctx)) return null;

  if (type === "project") {
    const project = await prisma.project.findFirst({
      where: { OR: [{ id }, { project_code: id }] },
      select: { id: true, project_code: true },
    });
    if (!project || !(await canViewProject(ctx, project.id))) return null;
    return pageOf(historyWhere("project", project.id, project.project_code), opts.cursor, opts.limit);
  }

  if (type === "task") {
    if (!(await canViewTask(ctx, id))) return null;
    return pageOf(historyWhere("task", id), opts.cursor, opts.limit);
  }

  const issue = await prisma.projectIssue.findUnique({ where: { id }, select: { id: true, project_id: true } });
  if (!issue || !(await canViewProject(ctx, issue.project_id))) return null;
  return pageOf(historyWhere("issue", issue.id), opts.cursor, opts.limit);
}

/**
 * กิจกรรมล่าสุดบน Dashboard
 *  - ผู้ดู Audit Trail ได้ → ทั้งหมด
 *  - คนอื่น → เฉพาะโปรเจกต์ที่ตัวเองเห็น (ไม่รวมข้อมูลฝั่งผู้ดูแลระบบ) + สิ่งที่ตัวเองทำ
 */
export async function recentActivityFor(ctx: SessionContext | null, limit = 50): Promise<AuditRow[]> {
  if (!isActiveContext(ctx)) return [];
  if (await canViewAuditTrail(ctx)) {
    return (await prisma.log.findMany({ orderBy: ORDER, take: limit })).map(toAuditRow);
  }
  const access = await getProjectAccess(ctx);
  const projectIds = access.all ? null : [...access.ids];
  const visible: Prisma.LogWhereInput[] = [];
  if (projectIds === null) visible.push({ project_id: { not: null } });
  else if (projectIds.length) visible.push({ project_id: { in: projectIds } });
  const where: Prisma.LogWhereInput = {
    OR: [...(visible.length ? [{ AND: [{ OR: visible }, NOT_ADMIN_ONLY] }] : []), ...(ctx.id ? [{ actor_id: ctx.id }] : [])],
  };
  if (!where.OR?.length) return [];
  return (await prisma.log.findMany({ where, orderBy: ORDER, take: limit })).map(toAuditRow);
}
