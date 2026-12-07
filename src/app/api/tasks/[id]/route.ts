import { audit, changedFields } from "@/lib/logger";
import { safeErrorMessage } from "@/lib/apiError";
import { parseJson, taskPayload } from "@/lib/validation";
import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { getSessionContext, canEditTask, canEditProject, canManageTask, assigneeIdsOf } from "@/lib/permissions";
import { isAdminRole } from "@/lib/roles";
import { parseAssigneeInput, resolveAssignees, validateParentTask } from "@/lib/taskAssignees";
import { syncTaskAssigneeRows } from "@/lib/assignmentSync";
import { restrictedTaskChanges } from "@/lib/taskEditRules";
import { taskProgressPatch } from "@/utils/status";
import { todayBangkok } from "@/utils/date";
import { v7 as uuidv7 } from "uuid";
import { prisma } from "@/lib/prisma";
import { updateProjectAndParentTasks } from "@/lib/taskUpdater";


import { sanitizeCustomData } from "@/constants/taskTypes";
import type { Prisma } from "@prisma/client";
import { invalidateDataCache } from "@/lib/dataCache";
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });

    const resolvedParams = await params;
    const taskId = resolvedParams.id;
    const parsed = await parseJson(req, taskPayload);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;

    const existingTask = await prisma.task.findUnique({
      where: { id: taskId }
    });
    
    if (!existingTask) {
      return NextResponse.json({ status: "error", message: "Task not found" }, { status: 404 });
    }

    const project = await prisma.project.findFirst({
      where: {
        OR: [
          { id: existingTask.project_id },
          { project_code: existingTask.project_id }
        ]
      }
    });
    
    if (!(await canEditTask(ctx, existingTask, project || undefined))) {
      return NextResponse.json({ status: "error", message: "Forbidden: You do not have permission to edit this task." }, { status: 403 });
    }
    
    const { task_name, description, assignee_id, start_date, due_date, status, priority, parent_task_id, percent_complete, custom_data } = body;

    // ผู้รับผิดชอบ: เปลี่ยนเฉพาะเมื่อส่งมา (ไม่ส่ง = คงเดิม) และเหลือเฉพาะผู้ใช้ที่มีอยู่จริง
    const resolved = assignee_id !== undefined ? await resolveAssignees(assignee_id) : null;
    const assigneeIdString = resolved ? resolved.idString : existingTask.assignee_id || "";
    const assigneeNameString = resolved ? resolved.nameString : existingTask.assignee_name || "";

    // ผู้รับงานที่ไม่ใช่ PM/หัวหน้า แก้ได้เฉพาะสถานะ ความคืบหน้า และรายละเอียด
    const canManage = await canManageTask(ctx, existingTask, project);
    if (!canManage) {
      const blocked = restrictedTaskChanges(existingTask, {
        task_name,
        // เทียบค่าที่ส่งมาตรง ๆ (ไม่ใช่ค่าที่กรองแล้ว) — กันผู้ใช้ที่ถูกลบในข้อมูลเดิมทำให้ดูเหมือนมีการเปลี่ยน
        assigneeIds: assignee_id !== undefined ? parseAssigneeInput(assignee_id) : undefined,
        start_date,
        due_date,
        priority,
        parent_task_id,
        custom_data,
      });
      if (blocked.length) {
        return NextResponse.json(
          {
            status: "error",
            message: `ผู้รับผิดชอบงานแก้ได้เฉพาะสถานะ ความคืบหน้า และรายละเอียด (แก้ไม่ได้: ${blocked.join(", ")}) กรุณาแจ้ง PM หรือหัวหน้า`,
          },
          { status: 403 }
        );
      }
    }

    if (parent_task_id !== undefined && (parent_task_id || null) !== (existingTask.parent_task_id || null)) {
      const parentError = await validateParentTask({
        taskId: existingTask.id,
        projectKeys: [existingTask.project_id, project?.id, project?.project_code].filter(Boolean) as string[],
        parentId: parent_task_id,
      });
      if (parentError) {
        return NextResponse.json({ status: "error", message: parentError }, { status: 400 });
      }
    }

    // งานหลักที่มีงานย่อย: สถานะ/% คำนวณจากงานย่อยเสมอ (เหมือน API เปลี่ยนสถานะ)
    // เดิมเว็บยอมให้เปลี่ยน แล้วระบบคำนวณทับกลับเงียบ ๆ
    const activeChildren = await prisma.task.count({
      where: { parent_task_id: existingTask.id, NOT: { status: { contains: "cancel", mode: "insensitive" } } },
    });
    const statusChanged = status !== undefined && status !== (existingTask.status || "");
    if (activeChildren > 0 && statusChanged) {
      return NextResponse.json(
        { status: "error", message: "สถานะของงานหลักคำนวณจากงานย่อย กรุณาเปลี่ยนที่งานย่อยแทน" },
        { status: 400 }
      );
    }

    // สถานะ / % / วันที่เสร็จจริง / ล่าช้า — สูตรเดียวกับ API สถานะและ LINE (วันนี้ = เวลาไทย)
    const progress =
      activeChildren > 0
        ? null
        : taskProgressPatch({
            existing: existingTask,
            status,
            percent: percent_complete,
            dueDate: due_date,
            today: todayBangkok(),
          });

    // เขียนใน transaction + ล็อกแถว: ผู้รับผิดชอบเขียนเฉพาะเมื่อส่งมา (ไม่เขียนค่าที่อ่านไว้ก่อนหน้า
    // ทับคนที่เพิ่ง join แผนพร้อมกัน) และ sync ตาราง TaskAssignee ไปด้วย
    await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${taskId} FOR UPDATE`;
    await tx.task.update({
      where: { id: taskId },
      data: {
        task_name: task_name !== undefined ? task_name : existingTask.task_name,
        description: description !== undefined ? description : existingTask.description,
        ...(resolved ? { assignee_id: assigneeIdString, assignee_name: assigneeNameString } : {}),
        start_date: start_date !== undefined ? start_date : existingTask.start_date,
        due_date: due_date !== undefined ? due_date : existingTask.due_date,
        priority: priority !== undefined ? priority : existingTask.priority,
        parent_task_id: parent_task_id !== undefined ? (parent_task_id === "" ? null : parent_task_id) : existingTask.parent_task_id,
        ...(progress
          ? {
              status: progress.status,
              percent_complete: progress.percent_complete,
              update_date: progress.update_date,
              is_delay: progress.is_delay,
            }
          : {}),
        custom_data: custom_data !== undefined
          ? (sanitizeCustomData(custom_data) as Prisma.InputJsonValue)
          : (existingTask.custom_data ?? undefined)
      }
    });
    if (resolved) await syncTaskAssigneeRows(tx, taskId, assigneeIdString);
    });

    // --- NOTIFICATION LOGIC ---
    const oldAssignees = new Set(assigneeIdsOf(existingTask.assignee_id));
    const addedAssignees = resolved ? resolved.ids.filter((id) => !oldAssignees.has(id.toLowerCase())) : [];
    
    if (addedAssignees.length > 0) {
      try {
        const notificationsData = addedAssignees.filter(uid => uid !== ctx.id).map(uid => ({
          id: uuidv7(),
          user_id: uid,
          title: `Task Assignment: ${task_name || existingTask.task_name}`,
          message: `You have been assigned to task: ${task_name || existingTask.task_name}`,
          link: `/projects/${encodeURIComponent(existingTask.project_id || "")}`,
          is_read: false
        }));

        if (notificationsData.length > 0) {
          await prisma.notification.createMany({
            data: notificationsData
          });
        }
      } catch (e) {
        console.error("Failed to send assignment notifications:", e);
      }
    }

    // Auto-update parent tasks and project progress
    if (existingTask.project_id) {
      await updateProjectAndParentTasks(existingTask.project_id);
    }

    invalidateDataCache("tasks", "projects");
    revalidatePath("/projects");
    revalidatePath(`/projects/${encodeURIComponent(existingTask.project_id || "")}`);

    const changes = changedFields(existingTask as unknown as Record<string, unknown>, {
      task_name, description, assignee_id: assigneeIdString, start_date, due_date,
      // บันทึกค่าที่เก็บจริง (เช่น ใส่ 100% → Done) ไม่ใช่ค่าที่ส่งมา
      status: progress ? progress.status : undefined,
      priority,
      parent_task_id,
      percent_complete: progress ? progress.percent_complete : undefined,
    }, ["task_name", "description", "assignee_id", "start_date", "due_date", "status", "priority", "parent_task_id", "percent_complete"]);
    if (Object.keys(changes).length) {
      await audit(ctx, {
        action: "UPDATE TASK",
        entity_type: "task",
        entity_id: existingTask.id,
        project_id: existingTask.project_id,
        label: task_name || existingTask.task_name,
        details: changes,
      });
    }

    return NextResponse.json({ status: "success", message: "Task updated successfully" });
  } catch (error: unknown) {
    const err = error as Error;
    console.error("API error updating task:", err);
    return NextResponse.json({ status: "error", message: safeErrorMessage(err, "Failed to update task") }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });

    const resolvedParams = await params;
    const taskId = resolvedParams.id;

    const existingTask = await prisma.task.findUnique({ where: { id: taskId } });
    if (!existingTask) {
      return NextResponse.json({ status: "error", message: "Task not found" }, { status: 404 });
    }

    const project = await prisma.project.findFirst({
      where: {
        OR: [
          { id: existingTask.project_id },
          { project_code: existingTask.project_id }
        ]
      }
    });

    // ลบงานถาวร (คอมเมนต์หายไปด้วย) ได้เฉพาะผู้ที่แก้ไขโปรเจกต์ได้ (PM / หัวหน้าแผนก / แอดมิน)
    // ผู้รับผิดชอบงานที่ไม่มีสิทธิ์แก้โปรเจกต์ให้เปลี่ยนสถานะเป็น Cancel แทน
    const canDelete = project ? await canEditProject(ctx, project) : isAdminRole(ctx.role_system);
    if (!canDelete) {
      return NextResponse.json(
        { status: "error", message: "ลบงานได้เฉพาะผู้ดูแลโปรเจกต์ หากไม่ทำแล้วให้เปลี่ยนสถานะเป็น Cancel" },
        { status: 403 }
      );
    }

    // งานย่อยจะถูกยกขึ้นเป็นงานระดับบน (onDelete: SetNull) — บันทึกไว้ใน log
    const orphanedSubtasks = await prisma.task.count({ where: { parent_task_id: taskId } });

    await prisma.task.delete({ where: { id: taskId } });

    if (existingTask.project_id) {
      await updateProjectAndParentTasks(existingTask.project_id);
    }

    if (ctx) {
      await audit(ctx, {
        action: "DELETE TASK",
        entity_type: "task",
        entity_id: existingTask.id,
        project_id: existingTask.project_id,
        label: existingTask.task_name || "Unknown Task",
        details: {
          status: existingTask.status,
          start_date: existingTask.start_date,
          due_date: existingTask.due_date,
          assignee_id: existingTask.assignee_id,
          percent_complete: existingTask.percent_complete,
          parent_task_id: existingTask.parent_task_id,
          orphaned_subtasks: orphanedSubtasks,
        },
      });
    }

    invalidateDataCache("tasks", "projects");
    revalidatePath("/projects");
    revalidatePath(`/projects/${encodeURIComponent(existingTask.project_id || "")}`);
    revalidatePath("/", "layout");

    return NextResponse.json({ status: "success", message: "Task deleted successfully" });
  } catch (error: unknown) {
    const err = error as Error;
    console.error("API error deleting task:", err);
    return NextResponse.json({ status: "error", message: safeErrorMessage(err, "Failed to delete task") }, { status: 500 });
  }
}

