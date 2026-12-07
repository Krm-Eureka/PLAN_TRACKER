import { v7 as uuidv7 } from "uuid";
import { prisma } from "@/lib/prisma";
import { audit } from "@/lib/logger";
import { canManageTask, canViewProject, isActiveContext, type SessionContext } from "@/lib/permissions";
import { updateProjectAndParentTasks } from "@/lib/taskUpdater";
import { isCancelStatus, isDoneStatus } from "@/constants/status";
import {
  isDependencyType,
  type CascadePreviewDto,
  type DependencyConflictDto,
  type DependencyType,
  type TaskDependencyDto,
} from "@/constants/taskDependencies";
import { toYMD } from "@/utils/date";
import { cascadeDates, dependencyProblem, findConflicts, type DepEdge, type DepTask } from "@/utils/taskDependencies";

/**
 * เฟส 6: ความสัมพันธ์ระหว่างงาน
 *  - ดู: คนที่เห็นโปรเจกต์ (canViewProject)
 *  - เพิ่ม/แก้/ลบ: คนที่จัดการงานได้ทั้งสองงาน (canManageTask — PM/หัวหน้า, ผู้รับงานอย่างเดียวไม่ได้)
 *  - เลื่อนต่อเนื่อง: ต้องจัดการได้ทุกงานที่จะเลื่อน · คำนวณใหม่ใน transaction (advisory lock ต่อโปรเจกต์)
 *    ถ้าผลไม่ตรงกับที่ผู้ใช้เห็นใน preview (signature) → 409
 *  - ไม่แตะ baseline และไม่เลื่อนงาน Done/Cancel
 */

export type DepResult<T> = { ok: true; data: T } | { ok: false; status: 400 | 403 | 404 | 409 | 422; message: string };
const fail = (status: 400 | 403 | 404 | 409 | 422, message: string) => ({ ok: false as const, status, message });

const TASK_SELECT = {
  id: true,
  project_id: true,
  task_name: true,
  start_date: true,
  due_date: true,
  parent_task_id: true,
  status: true,
  assignee_id: true,
} as const;

type TaskRow = { id: string; project_id: string; task_name: string; start_date: string | null; due_date: string | null; parent_task_id: string | null; status: string; assignee_id: string | null };
type DepRow = { id: string; predecessor_id: string; successor_id: string; type: string; lag_days: number; updated_at: Date };

const toDepTask = (t: TaskRow): DepTask => ({
  id: t.id,
  task_name: t.task_name,
  start_date: t.start_date,
  due_date: t.due_date,
  parent_task_id: t.parent_task_id,
  finished: isDoneStatus(t.status) || isCancelStatus(t.status),
});
const toEdge = (d: DepRow): DepEdge => ({
  id: d.id,
  predecessor_id: d.predecessor_id,
  successor_id: d.successor_id,
  type: isDependencyType(d.type) ? d.type : "FS",
  lag_days: d.lag_days,
});
const toDto = (d: DepRow): TaskDependencyDto => ({ ...toEdge(d), updated_at: d.updated_at.toISOString() });

type Db = Pick<typeof prisma, "task" | "taskDependency">;

async function loadGraph(db: Db, projectId: string) {
  const [tasks, deps] = await Promise.all([
    db.task.findMany({ where: { project_id: projectId }, select: TASK_SELECT }),
    db.taskDependency.findMany({ where: { project_id: projectId }, orderBy: { created_at: "asc" } }),
  ]);
  return { tasks: tasks as TaskRow[], deps: deps as DepRow[] };
}

async function findProject(id: string) {
  return prisma.project.findUnique({ where: { id }, include: { managers: { select: { user_id: true } }, departments: { select: { department_id: true } } } });
}
type ProjectRow = NonNullable<Awaited<ReturnType<typeof findProject>>>;

const label = (p: { project_code: string }, t: { task_name: string }) => `${p.project_code} · ${t.task_name}`;

/** ลายเซ็นของผล preview — ใช้ยืนยันว่าตอนบันทึกได้ผลเดิม */
export const cascadeSignature = (moves: readonly { task_id: string; to_start: string; to_due: string }[]) =>
  moves.map((m) => `${m.task_id}:${m.to_start}:${m.to_due}`).join("|");

/** dependency และจุดขัดกันของโปรเจกต์ */
export async function listDependencies(
  ctx: SessionContext,
  projectKey: string
): Promise<DepResult<{ dependencies: TaskDependencyDto[]; conflicts: DependencyConflictDto[] }>> {
  if (!isActiveContext(ctx)) return fail(403, "Forbidden");
  const project = await prisma.project.findFirst({ where: { OR: [{ id: projectKey }, { project_code: projectKey }] }, select: { id: true } });
  if (!project) return fail(404, "Project not found");
  if (!(await canViewProject(ctx, project.id))) return fail(403, "Forbidden");
  const { tasks, deps } = await loadGraph(prisma, project.id);
  return {
    ok: true,
    data: { dependencies: deps.map(toDto), conflicts: findConflicts(tasks.map(toDepTask), deps.map(toEdge)) },
  };
}

/** โหลดงาน + โปรเจกต์ และตรวจว่าจัดการงานได้ */
async function managedTask(ctx: SessionContext, taskId: string): Promise<DepResult<{ task: TaskRow; project: ProjectRow }>> {
  const task = (await prisma.task.findUnique({ where: { id: taskId }, select: TASK_SELECT })) as TaskRow | null;
  if (!task) return fail(404, "Task not found");
  const project = await findProject(task.project_id);
  if (!project) return fail(404, "Project not found");
  if (!(await canManageTask(ctx, task, project))) return fail(403, "Only the project manager or a lead can change task links");
  return { ok: true, data: { task, project } };
}

export async function createDependency(
  ctx: SessionContext,
  input: { predecessor_id: string; successor_id: string; type: DependencyType; lag_days: number }
): Promise<DepResult<TaskDependencyDto>> {
  if (!isActiveContext(ctx)) return fail(403, "Forbidden");
  const succ = await managedTask(ctx, input.successor_id);
  if (!succ.ok) return succ;
  const pred = await managedTask(ctx, input.predecessor_id);
  if (!pred.ok) return pred;
  const { project } = succ.data;
  if (pred.data.task.project_id !== project.id) return fail(422, "Both tasks must be in the same project");

  const r = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"taskdep:" + project.id}))`;
    const { tasks, deps } = await loadGraph(tx, project.id);
    const problem = dependencyProblem(tasks.map(toDepTask), deps.map(toEdge), input.predecessor_id, input.successor_id);
    if (problem) return fail(422, problem.message);
    const row = (await tx.taskDependency.create({
      data: { id: uuidv7(), project_id: project.id, predecessor_id: input.predecessor_id, successor_id: input.successor_id, type: input.type, lag_days: input.lag_days, created_by: ctx.id },
    })) as DepRow;
    return { ok: true as const, data: toDto(row) };
  });
  if (!r.ok) return r;
  await audit(ctx, {
    action: "ADD TASK DEPENDENCY",
    entity_type: "task",
    entity_id: input.successor_id,
    project_id: project.id,
    label: label(project, succ.data.task),
    details: {
      v: 2,
      before: {},
      after: { waits_on: pred.data.task.task_name, type: input.type, lag_days: input.lag_days },
      changed_fields: ["waits_on", "type", "lag_days"],
      meta: { dependency_id: r.data.id, predecessor_id: input.predecessor_id },
    },
  });
  return r;
}

async function managedDependency(ctx: SessionContext, id: string) {
  const dep = (await prisma.taskDependency.findUnique({ where: { id } })) as (DepRow & { project_id: string }) | null;
  if (!dep) return fail(404, "Link not found");
  const succ = await managedTask(ctx, dep.successor_id);
  if (!succ.ok) return succ.status === 404 ? fail(404, "Link not found") : succ;
  const pred = await managedTask(ctx, dep.predecessor_id);
  if (!pred.ok) return pred.status === 404 ? fail(404, "Link not found") : pred;
  return { ok: true as const, data: { dep, succ: succ.data, pred: pred.data } };
}

export async function updateDependency(
  ctx: SessionContext,
  id: string,
  input: { type?: DependencyType; lag_days?: number; expected_updated_at?: string | null }
): Promise<DepResult<TaskDependencyDto>> {
  if (!isActiveContext(ctx)) return fail(403, "Forbidden");
  const m = await managedDependency(ctx, id);
  if (!m.ok) return m;
  const { dep, succ, pred } = m.data;
  if (input.expected_updated_at && dep.updated_at.toISOString() !== input.expected_updated_at) {
    return fail(409, "Someone else changed this link. Reload and try again.");
  }
  const type = input.type ?? (isDependencyType(dep.type) ? dep.type : "FS");
  const lag = input.lag_days ?? dep.lag_days;
  if (type === dep.type && lag === dep.lag_days) return fail(400, "Nothing changed");
  const row = (await prisma.taskDependency.update({ where: { id }, data: { type, lag_days: lag } })) as DepRow;
  await audit(ctx, {
    action: "UPDATE TASK DEPENDENCY",
    entity_type: "task",
    entity_id: dep.successor_id,
    project_id: succ.project.id,
    label: label(succ.project, succ.task),
    details: {
      v: 2,
      before: { waits_on: pred.task.task_name, type: dep.type, lag_days: dep.lag_days },
      after: { waits_on: pred.task.task_name, type, lag_days: lag },
      changed_fields: [...(type !== dep.type ? ["type"] : []), ...(lag !== dep.lag_days ? ["lag_days"] : [])],
      meta: { dependency_id: id },
    },
  });
  return { ok: true, data: toDto(row) };
}

export async function deleteDependency(ctx: SessionContext, id: string): Promise<DepResult<{ id: string }>> {
  if (!isActiveContext(ctx)) return fail(403, "Forbidden");
  const m = await managedDependency(ctx, id);
  if (!m.ok) return m;
  const { dep, succ, pred } = m.data;
  await prisma.taskDependency.delete({ where: { id } });
  await audit(ctx, {
    action: "REMOVE TASK DEPENDENCY",
    entity_type: "task",
    entity_id: dep.successor_id,
    project_id: succ.project.id,
    label: label(succ.project, succ.task),
    details: {
      v: 2,
      before: { waits_on: pred.task.task_name, type: dep.type, lag_days: dep.lag_days },
      after: {},
      changed_fields: ["waits_on"],
      meta: { dependency_id: id },
    },
  });
  return { ok: true, data: { id } };
}

type Proposal = { task_id: string; start_date: string; due_date: string; only?: readonly string[] };

async function computeCascade(db: Db, ctx: SessionContext, task: TaskRow, project: ProjectRow, next: Proposal) {
  const { tasks, deps } = await loadGraph(db, task.project_id);
  const r = cascadeDates(tasks.map(toDepTask), deps.map(toEdge), task.id, next, undefined, next.only ? new Set(next.only) : undefined);
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const forbidden: CascadePreviewDto["forbidden"] = [];
  for (const mv of r.moves) {
    const t = byId.get(mv.task_id);
    if (t && !(await canManageTask(ctx, t, project))) forbidden.push({ task_id: t.id, task_name: t.task_name });
  }
  return { ...r, forbidden };
}

/** dry-run: ถ้างานนี้ได้วันใหม่ งานไหนต้องเลื่อนตาม (ยังไม่บันทึก) · only = เฉพาะงานที่ผู้ใช้ติ๊กเลือก (ไม่ส่ง = รายชื่อทั้งหมดที่เลื่อนได้) */
export async function previewCascade(ctx: SessionContext, input: Proposal): Promise<DepResult<CascadePreviewDto & { signature: string }>> {
  if (!isActiveContext(ctx)) return fail(403, "Forbidden");
  const m = await managedTask(ctx, input.task_id);
  if (!m.ok) return m;
  if (!toYMD(input.start_date) || !toYMD(input.due_date)) return fail(400, "Start and due dates are required");
  if (toYMD(input.due_date) < toYMD(input.start_date)) return fail(400, "The due date is before the start date");
  const r = await computeCascade(prisma, ctx, m.data.task, m.data.project, input);
  return { ok: true, data: { ...r, signature: cascadeSignature(r.moves) } };
}

/**
 * เลื่อนงานที่รองานนี้ตามวันที่ "บันทึกแล้ว" ของงานนี้ (หน้าเว็บบันทึกวันของงานนี้ผ่านช่องทางเดิมก่อน)
 * เลื่อนเฉพาะงานที่ผู้ใช้เลือก (only) · signature ต้องตรงกับผล preview ที่ใช้ only ชุดเดียวกัน ไม่งั้น 409
 */
export async function applyCascade(
  ctx: SessionContext,
  input: { task_id: string; only: readonly string[]; signature: string; reason?: string | null }
): Promise<DepResult<{ moved: number }>> {
  if (!isActiveContext(ctx)) return fail(403, "Forbidden");
  const m = await managedTask(ctx, input.task_id);
  if (!m.ok) return m;
  const { task, project } = m.data;
  const next = { task_id: task.id, start_date: toYMD(task.start_date), due_date: toYMD(task.due_date), only: input.only };
  if (!next.start_date || !next.due_date) return fail(400, "This task has no dates to follow");

  const r = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"taskdep:" + project.id}))`;
    const c = await computeCascade(tx, ctx, task, project, next);
    if (cascadeSignature(c.moves) !== input.signature) return fail(409, "The schedule changed since you reviewed it. Review the shift again.");
    if (c.forbidden.length) return fail(403, `You cannot move: ${c.forbidden.map((f) => f.task_name).join(", ")}`);
    if (c.truncated) return fail(422, "Too many tasks to shift at once");
    for (const mv of c.moves) await tx.task.update({ where: { id: mv.task_id }, data: { start_date: mv.to_start, due_date: mv.to_due } });
    return { ok: true as const, data: c };
  });
  if (!r.ok) return r;
  if (!r.data.moves.length) return { ok: true, data: { moved: 0 } };

  await updateProjectAndParentTasks(project.id);
  await audit(ctx, {
    action: "SHIFT FOLLOWING TASKS",
    entity_type: "task",
    entity_id: task.id,
    project_id: project.id,
    label: label(project, task),
    reason: input.reason?.trim() || null,
    details: {
      v: 2,
      before: Object.fromEntries(r.data.moves.map((mv) => [mv.task_name, `${mv.from_start} → ${mv.from_due}`])),
      after: Object.fromEntries(r.data.moves.map((mv) => [mv.task_name, `${mv.to_start} → ${mv.to_due}`])),
      changed_fields: r.data.moves.map((mv) => mv.task_name),
      meta: { moved: r.data.moves.length, selected: input.only.length, blocked_finished: r.data.blocked_finished.length, task_ids: r.data.moves.map((mv) => mv.task_id) },
    },
  });
  return { ok: true, data: { moved: r.data.moves.length } };
}

/**
 * ป้ายในหน้ารายการงาน: จำนวนงานที่ต้องรอ และวันเริ่มขัดกับ dependency หรือไม่ (2 query ไม่วนต่องาน)
 * ใช้หลังกรองสิทธิ์แล้วเท่านั้น (taskIds = งานที่ผู้ใช้เห็นอยู่แล้ว)
 */
export async function dependencyFlags(taskIds: readonly string[]): Promise<Map<string, { waiting_on: number; date_conflict: boolean }>> {
  const out = new Map<string, { waiting_on: number; date_conflict: boolean }>();
  if (!taskIds.length) return out;
  const deps = (await prisma.taskDependency.findMany({ where: { successor_id: { in: [...taskIds] } } })) as DepRow[];
  if (!deps.length) return out;
  const ids = [...new Set(deps.flatMap((d) => [d.predecessor_id, d.successor_id]))];
  const tasks = (await prisma.task.findMany({ where: { id: { in: ids } }, select: TASK_SELECT })) as TaskRow[];
  const conflicted = new Set(findConflicts(tasks.map(toDepTask), deps.map(toEdge)).map((c) => c.successor_id));
  for (const d of deps) {
    const cur = out.get(d.successor_id) ?? { waiting_on: 0, date_conflict: conflicted.has(d.successor_id) };
    cur.waiting_on += 1;
    out.set(d.successor_id, cur);
  }
  return out;
}
