import { prisma } from "@/lib/prisma";
import { audit, type LogSource } from "@/lib/logger";
import { canEditTask, type SessionContext } from "@/lib/permissions";
import { updateProjectAndParentTasks } from "@/lib/taskUpdater";
import { isDoneStatus, normalizeTaskStatus } from "@/constants/status";
import { getOnHoldResumeDates, taskProgressPatch } from "@/utils/status";
import { todayBangkok } from "@/utils/date";

export type UpdateTaskStatusResult =
  | {
      ok: true;
      taskId: string;
      taskName: string;
      projectId: string;
      projectCode: string;
      projectName: string;
      oldStatus: string;
      newStatus: string;
      newPercent: string;
      projectProgress: string | null;
      projectStatus: string | null;
      isDone: boolean;
      updateDate: string;
      isDelay: boolean;
      resumeDates: { start_date: string; due_date?: string } | null;
    }
  | {
      ok: false;
      status: 400 | 403 | 404;
      message: string;
    };

/**
 * Shared task status update logic used by both the Web API and LINE OA webhook.
 * Guarantees canonical status normalization, RBAC enforcement, parent/project
 * progress rollup, and activity logging stay identical across all channels.
 */
export async function updateTaskStatusCore(params: {
  ctx: SessionContext;
  taskId: string;
  newStatus: string;
  /** ช่องทางที่สั่ง (Activity Log) — webhook LINE ส่ง "LINE" */
  source?: LogSource;
}): Promise<UpdateTaskStatusResult> {
  const normalizedStatus = normalizeTaskStatus(String(params.newStatus || ""));
  if (!normalizedStatus) {
    return { ok: false, status: 400, message: "Unknown status" };
  }

  const foundTask = await prisma.task.findUnique({
    where: { id: String(params.taskId).trim() },
  });

  if (!foundTask) {
    return { ok: false, status: 404, message: "Task not found" };
  }

  // งานหลักที่มีงานย่อย: สถานะคำนวณจากงานย่อยเสมอ ถ้าให้เปลี่ยนตรงๆ ระบบจะคำนวณทับกลับทันที
  const activeChildren = await prisma.task.count({
    where: {
      parent_task_id: foundTask.id,
      NOT: { status: { contains: "cancel", mode: "insensitive" } },
    },
  });
  if (activeChildren > 0) {
    return {
      ok: false,
      status: 400,
      message: "A parent task's status comes from its subtasks. Change the subtasks instead.",
    };
  }

  const taskProjectId = foundTask.project_id;
  const project = await prisma.project.findFirst({
    where: {
      OR: [{ id: taskProjectId }, { project_code: taskProjectId }],
    },
  });

  if (!(await canEditTask(params.ctx, foundTask, project || undefined))) {
    return {
      ok: false,
      status: 403,
      message: "Forbidden: You do not have permission to edit this task's status.",
    };
  }

  // วันนี้ตามเวลาไทย (เดิมใช้ UTC → ช่วง 00:00–06:59 น. บันทึกวันที่เสร็จเป็นเมื่อวาน)
  const today = todayBangkok();
  const oldStatus = foundTask.status || "";

  const resumeDates = getOnHoldResumeDates(
    oldStatus,
    normalizedStatus,
    foundTask.start_date,
    foundTask.due_date,
    today
  );

  // สถานะ/%/วันที่เสร็จ/ล่าช้า — สูตรเดียวกับหน้าเว็บและคำสั่ง LINE
  const patch = taskProgressPatch({
    existing: foundTask,
    status: normalizedStatus,
    dueDate: resumeDates?.due_date,
    today,
  });
  const isDone = isDoneStatus(patch.status);
  const newPercent = patch.percent_complete;
  const delayFlag = patch.is_delay;

  // สถานะเดิม (เช่น กดปุ่มซ้ำตอนเน็ตช้า) → ไม่เขียน/ไม่คำนวณใหม่/ไม่บันทึก log ซ้ำ
  const unchanged =
    patch.status === oldStatus &&
    patch.percent_complete === (foundTask.percent_complete || "0") &&
    !resumeDates;

  if (!unchanged) {
    await prisma.task.update({
      where: { id: foundTask.id },
      data: {
        status: patch.status,
        update_date: patch.update_date,
        is_delay: patch.is_delay,
        percent_complete: patch.percent_complete,
        ...(resumeDates && { start_date: resumeDates.start_date }),
        ...(resumeDates?.due_date && { due_date: resumeDates.due_date }),
      },
    });

    if (taskProjectId) {
      await updateProjectAndParentTasks(taskProjectId);
    }
  }

  const refreshedProject = project
    ? await prisma.project.findUnique({
        where: { id: project.id },
        select: { progress: true, status: true },
      })
    : null;

  if (!unchanged) {
    await audit(params.ctx, {
      action: "UPDATE TASK STATUS",
      entity_type: "task",
      entity_id: foundTask.id,
      project_id: project?.id || foundTask.project_id,
      label: `${project?.project_code ? `${project.project_code} · ` : ""}${foundTask.task_name || ""}`,
      details: {
        status: { from: oldStatus || null, to: patch.status },
        percent_complete: { from: foundTask.percent_complete ?? null, to: patch.percent_complete },
        ...(resumeDates ? { resumed: resumeDates } : {}),
      },
      source: params.source || "WEB",
    });
  }

  return {
    ok: true,
    taskId: foundTask.id,
    taskName: foundTask.task_name,
    projectId: project?.id || foundTask.project_id,
    projectCode: project?.project_code || "",
    projectName: project?.project_name || "",
    oldStatus,
    newStatus: patch.status,
    newPercent,
    projectProgress: refreshedProject?.progress ?? project?.progress ?? null,
    projectStatus: refreshedProject?.status ?? project?.status ?? null,
    isDone,
    updateDate: patch.update_date || today,
    isDelay: delayFlag,
    resumeDates: resumeDates ?? null,
  };
}
