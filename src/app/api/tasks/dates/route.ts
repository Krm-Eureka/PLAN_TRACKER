import { safeErrorMessage } from "@/lib/apiError";
import { parseJson, taskDatesPayload } from "@/lib/validation";
import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { audit, changedFields } from "@/lib/logger";
import { getSessionContext, canEditTask, canManageTask } from "@/lib/permissions";
import { taskProgressPatch } from "@/utils/status";
import { todayBangkok, toYMD } from "@/utils/date";
import { updateProjectAndParentTasks } from "@/lib/taskUpdater";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { invalidateDataCache } from "@/lib/dataCache";

export async function PUT(req: NextRequest) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });

    const parsed = await parseJson(req, taskDatesPayload);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    const { task_id, start_date, due_date, percent_complete, update_date } = body;

    if (!task_id) {
      return NextResponse.json({ status: "error", message: "Missing task_id" }, { status: 400 });
    }

    const task = await prisma.task.findUnique({
      where: { id: task_id }
    });

    if (!task) {
      return NextResponse.json({ status: "error", message: "Task not found" }, { status: 404 });
    }

    const project = await prisma.project.findFirst({
      where: {
        OR: [
          { id: task.project_id },
          { project_code: task.project_id }
        ]
      }
    });

    if (!(await canEditTask(ctx, task, project || undefined))) {
      return NextResponse.json({ status: "error", message: "Forbidden: You do not have permission to edit this task." }, { status: 403 });
    }

    // วันที่แผน/วันที่เสร็จจริง: เฉพาะ PM / หัวหน้า (กติกาเดียวกับฟอร์มแก้งาน — ผู้รับงานเลื่อนวันเองไม่ได้)
    const datesChanged = [
      ["start_date", start_date],
      ["due_date", due_date],
      ["update_date", update_date],
    ].some(([k, v]) => v !== undefined && toYMD(v as string) !== toYMD((task as Record<string, unknown>)[k as string] as string));
    if (datesChanged && !(await canManageTask(ctx, task, project))) {
      return NextResponse.json(
        { status: "error", message: "ผู้รับผิดชอบงานเลื่อนวันที่เองไม่ได้ กรุณาแจ้ง PM หรือหัวหน้า" },
        { status: 403 }
      );
    }

    const dataToUpdate: Prisma.TaskUpdateInput = {};
    if (start_date !== undefined) dataToUpdate.start_date = start_date;
    if (due_date !== undefined) dataToUpdate.due_date = due_date;
    if (update_date !== undefined) dataToUpdate.update_date = update_date;

    // % จากแถบ Gantt: สูตรเดียวกับทุกช่องทาง (เช่น 100% → Done) และงานหลักคำนวณจากงานย่อย
    if (percent_complete !== undefined && String(percent_complete) !== String(task.percent_complete ?? "")) {
      const children = await prisma.task.count({
        where: { parent_task_id: task.id, NOT: { status: { contains: "cancel", mode: "insensitive" } } },
      });
      if (children > 0) {
        return NextResponse.json(
          { status: "error", message: "ความคืบหน้าของงานหลักคำนวณจากงานย่อย กรุณาอัปเดตที่งานย่อย" },
          { status: 400 }
        );
      }
      const patch = taskProgressPatch({
        existing: task,
        percent: percent_complete,
        dueDate: due_date,
        today: todayBangkok(),
      });
      dataToUpdate.percent_complete = patch.percent_complete;
      dataToUpdate.status = patch.status;
      dataToUpdate.is_delay = patch.is_delay;
      if (update_date === undefined) dataToUpdate.update_date = patch.update_date;
    }

    if (Object.keys(dataToUpdate).length) {
      await prisma.task.update({
        where: { id: task_id },
        data: dataToUpdate,
      });
      if (task.project_id) await updateProjectAndParentTasks(task.project_id);
    }

    invalidateDataCache("tasks", "projects");
    revalidatePath("/tasks");

    const changes = changedFields(task as unknown as Record<string, unknown>, dataToUpdate as Record<string, unknown>, [
      "start_date",
      "due_date",
      "update_date",
      "percent_complete",
      "status",
    ]);
    if (Object.keys(changes).length) {
      await audit(ctx, {
        action: "UPDATE TASK DATES",
        entity_type: "task",
        entity_id: task.id,
        project_id: project?.id || task.project_id,
        label: `${project?.project_code ? `${project.project_code} · ` : ""}${task.task_name}`,
        details: changes,
      });
    }

    return NextResponse.json({ status: "success", message: "Task updated successfully" });
  } catch (error: unknown) {
    const err = error as Error;
    console.error("PUT /api/tasks/dates error:", err);
    return NextResponse.json({ status: "error", message: safeErrorMessage(err, "Failed to update task") }, { status: 500 });
  }
}
