import { v7 as uuidv7 } from "uuid";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { audit } from "@/lib/logger";
import { canEditProject, canViewProject, isActiveContext, type SessionContext } from "@/lib/permissions";
import { toYMD } from "@/utils/date";
import { BASELINE_REASON_MIN, type BaselineSummaryDto, type BaselineVersionDto } from "@/constants/baseline";

/**
 * Baseline (เฟส 5)
 *  - Save baseline / Re-baseline: คนที่แก้โปรเจกต์ได้ (canEditProject)
 *  - Re-baseline (มี baseline แล้ว) ต้องมีเหตุผล ≥ BASELINE_REASON_MIN ตัวอักษร
 *  - ทำใน transaction เดียว: วัน baseline ของทุกงาน + โปรเจกต์ + แถวประวัติ — ล้มกลางทางไม่เหลือครึ่งๆ
 *  - คอลัมน์ baseline_* แก้ได้ที่ไฟล์นี้ที่เดียว (reschedule / แก้งาน / แก้โปรเจกต์ ไม่แตะ)
 */

export type BaselineResult<T> = { ok: true; data: T } | { ok: false; status: 403 | 404 | 409 | 422; message: string };

const fail = (status: 403 | 404 | 409 | 422, message: string) => ({ ok: false as const, status, message });

type Setter = { name_en: string | null; name_th: string | null; nickname: string | null } | null;
const setterName = (s: Setter) => (s ? s.name_en || s.name_th || s.nickname || "" : "");
const ymdOrNull = (v: string | null | undefined) => toYMD(v) || null;

async function findProject(projectKey: string) {
  return prisma.project.findFirst({ where: { OR: [{ id: projectKey }, { project_code: projectKey }] } });
}

/** ประวัติ baseline ของโปรเจกต์ (ใหม่สุดก่อน) — ต้องเห็นโปรเจกต์ได้ */
export async function getBaselineSummary(ctx: SessionContext, projectKey: string): Promise<BaselineResult<BaselineSummaryDto>> {
  if (!isActiveContext(ctx)) return fail(403, "Forbidden");
  const project = await findProject(projectKey);
  if (!project) return fail(404, "Project not found");
  if (!(await canViewProject(ctx, project.id))) return fail(403, "Forbidden");

  const rows = await prisma.projectBaseline.findMany({
    where: { project_id: project.id },
    orderBy: { version: "desc" },
    include: { setter: { select: { name_en: true, name_th: true, nickname: true } } },
  });
  const history: BaselineVersionDto[] = rows.map((r) => ({
    version: r.version,
    start_date: r.start_date,
    end_date: r.end_date,
    task_count: r.task_count,
    reason: r.reason,
    set_by_name: setterName(r.setter),
    created_at: r.created_at.toISOString(),
  }));
  return {
    ok: true,
    data: {
      version: project.baseline_version,
      start_date: project.baseline_start_date,
      end_date: project.baseline_end_date,
      set_at: project.baseline_set_at ? project.baseline_set_at.toISOString() : null,
      history,
    },
  };
}

/** บันทึกแผนปัจจุบันเป็น baseline เวอร์ชันใหม่ */
export async function saveBaseline(
  ctx: SessionContext,
  projectKey: string,
  input: { reason?: string | null }
): Promise<BaselineResult<{ version: number; task_count: number }>> {
  if (!isActiveContext(ctx)) return fail(403, "Forbidden");
  const project = await findProject(projectKey);
  if (!project) return fail(404, "Project not found");
  if (!(await canEditProject(ctx, project))) return fail(403, "You cannot set the baseline of this project");

  const reason = (input.reason || "").trim();
  const rebaseline = project.baseline_version > 0;
  if (rebaseline && reason.length < BASELINE_REASON_MIN) {
    return fail(422, `Enter a reason for re-baselining (at least ${BASELINE_REASON_MIN} characters)`);
  }

  const prevVersion = project.baseline_version;
  const version = prevVersion + 1;
  const start = ymdOrNull(project.start_date);
  const end = ymdOrNull(project.end_date);
  const now = new Date();

  let taskCount = 0;
  try {
    taskCount = await prisma.$transaction(async (tx) => {
      // เปลี่ยนเวอร์ชันแบบมีเงื่อนไข: กดพร้อมกันสองครั้ง → ครั้งที่สองไม่ผ่าน (กันข้ามเวอร์ชัน)
      const bumped = await tx.project.updateMany({
        where: { id: project.id, baseline_version: prevVersion },
        data: { baseline_version: version, baseline_start_date: start, baseline_end_date: end, baseline_set_at: now, baseline_set_by: ctx.id || null },
      });
      if (bumped.count !== 1) throw new BaselineConflict();

      // วันของงานที่อ่านไม่ได้ (ไม่ใช่ YYYY-MM-DD) → null; ไม่แตะ updated_at ของงาน
      await tx.$executeRaw(Prisma.sql`
        UPDATE "Task" SET
          "baseline_start_date" = substring("start_date" from '^(\\d{4}-\\d{2}-\\d{2})'),
          "baseline_due_date"   = substring("due_date"   from '^(\\d{4}-\\d{2}-\\d{2})')
        WHERE "project_id" = ${project.id}`);
      const withDates = await tx.task.count({
        where: { project_id: project.id, OR: [{ baseline_start_date: { not: null } }, { baseline_due_date: { not: null } }] },
      });
      await tx.projectBaseline.create({
        data: { id: uuidv7(), project_id: project.id, version, start_date: start, end_date: end, task_count: withDates, reason: reason || null, set_by: ctx.id || null },
      });
      return withDates;
    });
  } catch (e) {
    if (e instanceof BaselineConflict || (e as { code?: string } | null)?.code === "P2002") {
      return fail(409, "The baseline was just changed by someone else. Reload and try again");
    }
    throw e;
  }

  await audit(ctx, {
    action: rebaseline ? "REBASELINE" : "SET BASELINE",
    entity_type: "project",
    entity_id: project.id,
    project_id: project.id,
    label: `${project.project_code} - ${project.project_name}`,
    reason: reason || null,
    details: {
      v: 2,
      before: { baseline_version: prevVersion, baseline_start_date: project.baseline_start_date, baseline_end_date: project.baseline_end_date },
      after: { baseline_version: version, baseline_start_date: start, baseline_end_date: end },
      meta: { tasks_baselined: taskCount },
    },
  });
  return { ok: true, data: { version, task_count: taskCount } };
}

class BaselineConflict extends Error {
  constructor() {
    super("baseline version changed");
  }
}
