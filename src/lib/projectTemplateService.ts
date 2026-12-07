import { v7 as uuidv7 } from "uuid";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { audit } from "@/lib/logger";
import { uniqueViolationField } from "@/lib/apiError";
import { canEditProject, canManageTemplates, isActiveContext, type SessionContext } from "@/lib/permissions";
import { updateProjectAndParentTasks } from "@/lib/taskUpdater";
import { isValidDateStr } from "@/utils/week";
import type { TemplateDetail, TemplateList, TemplateSummary, TemplateTaskInput } from "@/constants/projectTemplates";
import { getQuota } from "@/lib/limitService";
import { templateNameKey, templateTaskIssues, tasksFromTemplate, type TemplateIssue, type TemplateTaskRow } from "@/utils/projectTemplates";

/**
 * Project Templates (เฟส 4)
 *  - ทุกคนที่บัญชีใช้งานได้ดู/ใช้เทมเพลตที่เปิดอยู่ได้
 *  - สร้าง/แก้/ปิด/ลบ: แอดมิน หรือ role ที่เปิดสวิตช์ can_manage_templates
 *  - บันทึกงานทั้งชุดแบบแทนที่ (ลบของเดิม สร้างใหม่) ใน transaction เดียว — ล้มกลางทางไม่เหลือข้อมูลครึ่งๆ
 */

export type TemplateInput = {
  name: string;
  description: string | null;
  project_type: string | null;
  is_active: boolean;
  tasks: TemplateTaskInput[];
};

export type TemplateResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: 403 | 404 | 409 | 422; message: string; issues?: TemplateIssue[] };

const fail = (status: 403 | 404 | 409 | 422, message: string, issues?: TemplateIssue[]) => ({ ok: false as const, status, message, issues });

const SUMMARY_SELECT = {
  id: true,
  name: true,
  description: true,
  project_type: true,
  is_active: true,
  updated_at: true,
  creator: { select: { name_en: true, name_th: true, nickname: true } },
  _count: { select: { tasks: true } },
} as const;

type SummaryRow = Prisma.ProjectTemplateGetPayload<{ select: typeof SUMMARY_SELECT }>;

function toSummary(r: SummaryRow): TemplateSummary {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    project_type: r.project_type,
    is_active: r.is_active,
    task_count: r._count.tasks,
    creator_name: r.creator ? r.creator.name_en || r.creator.name_th || r.creator.nickname || "" : "",
    updated_at: r.updated_at.toISOString(),
  };
}

/** รายการเทมเพลต — เทมเพลตที่ปิดไว้เห็นเฉพาะผู้จัดการเทมเพลต */
export async function listTemplates(ctx: SessionContext, includeInactive = false): Promise<TemplateResult<TemplateList>> {
  if (!isActiveContext(ctx)) return fail(403, "Forbidden");
  const canManage = await canManageTemplates(ctx);
  const rows = await prisma.projectTemplate.findMany({
    where: includeInactive && canManage ? {} : { is_active: true },
    select: SUMMARY_SELECT,
    orderBy: [{ name: "asc" }],
  });
  return { ok: true, data: { templates: rows.map(toSummary), can_manage: canManage, task_limit: await getQuota("template_tasks") } };
}

export async function getTemplate(ctx: SessionContext, id: string): Promise<TemplateResult<TemplateDetail>> {
  if (!isActiveContext(ctx)) return fail(403, "Forbidden");
  const row = await prisma.projectTemplate.findUnique({
    where: { id },
    select: { ...SUMMARY_SELECT, tasks: { orderBy: { sort_order: "asc" } } },
  });
  if (!row || (!row.is_active && !(await canManageTemplates(ctx)))) return fail(404, "Template not found");
  return {
    ok: true,
    data: {
      ...toSummary(row),
      tasks: row.tasks.map((t) => ({
        id: t.id,
        key: t.id,
        parent_key: t.parent_id,
        task_name: t.task_name,
        description: t.description,
        priority: t.priority,
        task_type: t.task_type,
        phase_tags: t.phase_tags,
        start_offset_days: t.start_offset_days,
        duration_days: t.duration_days,
      })),
    },
  };
}

/** แปลง key ชั่วคราวของหน้าแก้ไขเป็น id จริง (งานหลักมาก่อนงานย่อยเสมอ — ตรวจแล้วใน templateTaskIssues) */
function taskRows(templateId: string, tasks: readonly TemplateTaskInput[]): Prisma.ProjectTemplateTaskCreateManyInput[] {
  const idOf = new Map<string, string>();
  return tasks.map((t, i) => {
    const id = uuidv7();
    idOf.set(t.key, id);
    return {
      id,
      template_id: templateId,
      parent_id: t.parent_key ? idOf.get(t.parent_key)! : null,
      sort_order: i,
      task_name: t.task_name,
      description: t.description,
      priority: t.priority,
      task_type: t.task_type,
      phase_tags: t.phase_tags,
      start_offset_days: t.start_offset_days,
      duration_days: t.duration_days,
    };
  });
}

async function checkInput(input: TemplateInput, exceptId?: string): Promise<ReturnType<typeof fail> | null> {
  const issues = templateTaskIssues(input.tasks, await getQuota("template_tasks"));
  if (issues.length) return fail(422, issues[0].message, issues);
  const dup = await prisma.projectTemplate.findFirst({
    where: { name_key: templateNameKey(input.name), ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true },
  });
  if (dup) return fail(409, `A template named "${input.name.trim()}" already exists`);
  return null;
}

const templateLabel = (name: string) => `Template · ${name}`;

export async function createTemplate(ctx: SessionContext, input: TemplateInput): Promise<TemplateResult<TemplateSummary>> {
  if (!(await canManageTemplates(ctx))) return fail(403, "Your role cannot manage project templates");
  const bad = await checkInput(input);
  if (bad) return bad;

  const id = uuidv7();
  try {
    const row = await prisma.$transaction(async (tx) => {
      await tx.projectTemplate.create({
        data: {
          id,
          name: input.name.trim(),
          name_key: templateNameKey(input.name),
          description: input.description,
          project_type: input.project_type,
          is_active: input.is_active,
          created_by: ctx.id,
        },
      });
      if (input.tasks.length) await tx.projectTemplateTask.createMany({ data: taskRows(id, input.tasks) });
      return tx.projectTemplate.findUniqueOrThrow({ where: { id }, select: SUMMARY_SELECT });
    });
    await audit(ctx, {
      action: "CREATE TEMPLATE",
      entity_type: "template",
      entity_id: id,
      label: templateLabel(row.name),
      details: { v: 2, after: { name: row.name, project_type: row.project_type, is_active: row.is_active, task_count: input.tasks.length } },
    });
    return { ok: true, data: toSummary(row) };
  } catch (e) {
    if (uniqueViolationField(e)) return fail(409, `A template named "${input.name.trim()}" already exists`);
    throw e;
  }
}

export async function updateTemplate(ctx: SessionContext, id: string, input: TemplateInput): Promise<TemplateResult<TemplateSummary>> {
  if (!(await canManageTemplates(ctx))) return fail(403, "Your role cannot manage project templates");
  const cur = await prisma.projectTemplate.findUnique({ where: { id }, select: { ...SUMMARY_SELECT } });
  if (!cur) return fail(404, "Template not found");
  const bad = await checkInput(input, id);
  if (bad) return bad;

  try {
    const row = await prisma.$transaction(async (tx) => {
      await tx.projectTemplate.update({
        where: { id },
        data: {
          name: input.name.trim(),
          name_key: templateNameKey(input.name),
          description: input.description,
          project_type: input.project_type,
          is_active: input.is_active,
        },
      });
      // งานทั้งชุดแทนที่ของเดิม (งานย่อยถูกลบตาม FK cascade)
      await tx.projectTemplateTask.deleteMany({ where: { template_id: id } });
      if (input.tasks.length) await tx.projectTemplateTask.createMany({ data: taskRows(id, input.tasks) });
      return tx.projectTemplate.findUniqueOrThrow({ where: { id }, select: SUMMARY_SELECT });
    });

    const before = { name: cur.name, description: cur.description, project_type: cur.project_type, is_active: cur.is_active, task_count: cur._count.tasks };
    const after = { name: input.name.trim(), description: input.description, project_type: input.project_type, is_active: input.is_active, task_count: input.tasks.length };
    const changed = (Object.keys(after) as (keyof typeof after)[]).filter((k) => before[k] !== after[k]);
    await audit(ctx, {
      action: "UPDATE TEMPLATE",
      entity_type: "template",
      entity_id: id,
      label: templateLabel(row.name),
      details: { v: 2, before, after, changed_fields: changed.length ? changed : ["tasks"] },
    });
    return { ok: true, data: toSummary(row) };
  } catch (e) {
    if (uniqueViolationField(e)) return fail(409, `A template named "${input.name.trim()}" already exists`);
    throw e;
  }
}

/** ลบเทมเพลต — โปรเจกต์ที่สร้างจากเทมเพลตนี้ไปแล้วไม่กระทบ (คัดลอกไปแล้ว ไม่ได้ผูกกัน) */
export async function deleteTemplate(ctx: SessionContext, id: string): Promise<TemplateResult<{ id: string }>> {
  if (!(await canManageTemplates(ctx))) return fail(403, "Your role cannot manage project templates");
  const cur = await prisma.projectTemplate.findUnique({ where: { id }, select: SUMMARY_SELECT });
  if (!cur) return fail(404, "Template not found");
  await prisma.projectTemplate.delete({ where: { id } });
  await audit(ctx, {
    action: "DELETE TEMPLATE",
    entity_type: "template",
    entity_id: id,
    label: templateLabel(cur.name),
    details: { v: 2, before: { name: cur.name, project_type: cur.project_type, task_count: cur._count.tasks } },
  });
  return { ok: true, data: { id } };
}

// ---------------------------------------------------------------------------
// ใช้เทมเพลตกับโปรเจกต์ (เฟส 4b)
// ---------------------------------------------------------------------------
export type TemplateForUse = { id: string; name: string; tasks: TemplateTaskRow[] };

/** โหลดเทมเพลตที่จะใช้ — เทมเพลตที่ปิดไว้ใช้ได้เฉพาะผู้จัดการเทมเพลต */
export async function loadTemplateForUse(ctx: SessionContext, templateId: string): Promise<TemplateResult<TemplateForUse>> {
  const r = await getTemplate(ctx, templateId);
  if (!r.ok) return r;
  if (!r.data.tasks.length) return fail(422, `Template "${r.data.name}" has no tasks`);
  return { ok: true, data: { id: r.data.id, name: r.data.name, tasks: r.data.tasks } };
}

/**
 * สร้างงานจากเทมเพลตภายใน transaction ที่ผู้เรียกเปิดไว้ (ใช้ทั้งตอนสร้างโปรเจกต์ใหม่และเพิ่มให้โปรเจกต์เดิม)
 * งานใหม่: สถานะ To Do, 0%, ไม่มีผู้รับผิดชอบ, ลำดับต่อท้ายงานหลักที่มีอยู่
 */
export async function createTasksFromTemplateTx(
  tx: Prisma.TransactionClient,
  input: { projectId: string; template: TemplateForUse; anchor: string }
): Promise<number> {
  const existing = await tx.task.findMany({ where: { project_id: input.projectId }, select: { parent_task_id: true, task_order: true } });
  const rows = tasksFromTemplate(input.template.tasks, input.anchor, existing, uuidv7);
  await tx.task.createMany({
    data: rows.map((t) => ({
      id: t.id,
      project_id: input.projectId,
      task_name: t.task_name,
      description: t.description,
      assignee_id: "",
      assignee_name: "",
      start_date: t.start_date,
      due_date: t.due_date,
      update_date: "",
      is_delay: false,
      status: "To Do",
      priority: t.priority,
      task_order: t.task_order,
      percent_complete: "0",
      parent_task_id: t.parent_task_id,
      custom_data: t.custom_data as Prisma.InputJsonValue,
    })),
  });
  return rows.length;
}

/** เพิ่มงานจากเทมเพลตให้โปรเจกต์ที่มีอยู่ — ต้องแก้โปรเจกต์นั้นได้; งานเดิมไม่ถูกแตะ */
export async function applyTemplateToProject(
  ctx: SessionContext,
  projectKey: string,
  input: { template_id: string; anchor_date?: string | null }
): Promise<TemplateResult<{ created: number; anchor: string }>> {
  if (!isActiveContext(ctx)) return fail(403, "Forbidden");
  const project = await prisma.project.findFirst({ where: { OR: [{ id: projectKey }, { project_code: projectKey }] } });
  if (!project) return fail(404, "Project not found");
  if (!(await canEditProject(ctx, project))) return fail(403, "You cannot add tasks to this project");

  const anchor = input.anchor_date || project.start_date || "";
  if (!isValidDateStr(anchor)) return fail(422, "Set the project's start date or choose a date to start from");

  const tpl = await loadTemplateForUse(ctx, input.template_id);
  if (!tpl.ok) return tpl;

  const created = await prisma.$transaction((tx) =>
    createTasksFromTemplateTx(tx, { projectId: project.id, template: tpl.data, anchor: anchor.slice(0, 10) })
  );
  // งานใหม่เปลี่ยน % / สถานะของโปรเจกต์
  await updateProjectAndParentTasks(project.id);
  await audit(ctx, {
    action: "APPLY TEMPLATE",
    entity_type: "project",
    entity_id: project.id,
    project_id: project.id,
    label: `${project.project_code} - ${project.project_name}`,
    details: { v: 2, meta: { template_id: tpl.data.id, template_name: tpl.data.name, tasks_added: created, start_from: anchor.slice(0, 10) } },
  });
  return { ok: true, data: { created, anchor: anchor.slice(0, 10) } };
}
