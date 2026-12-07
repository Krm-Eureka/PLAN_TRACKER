import { audit } from "@/lib/logger";
import { safeErrorMessage } from "@/lib/apiError";
import { NextRequest, NextResponse } from "next/server";
import { getSessionContext, canEditProject } from "@/lib/permissions";
import { parseJson, reschedulePayload } from "@/lib/validation";
import { authOptions } from "@/app/api/auth/[...nextauth]/route";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { revalidatePath, revalidateTag } from "next/cache";

import { addDaysYMD, diffDaysYMD } from "@/utils/date";
import { isCancelStatus, isDoneStatus } from "@/constants/status";
import { updateProjectAndParentTasks } from "@/lib/taskUpdater";
import { invalidateDataCache } from "@/lib/dataCache";

/** เลื่อนวันที่แบบนับเป็นวัน (อ่าน DD/MM/YYYY เดิมถูก, ไม่เพี้ยนตาม timezone); อ่านไม่ได้ = คงค่าเดิม */
function shiftDate(dateStr: string | null, deltaDays: number): string | null {
  if (!dateStr) return dateStr;
  return addDaysYMD(dateStr, deltaDays) || dateStr;
}

/** งานที่จบแล้ว (Done/Cancel ทุกรูปแบบการสะกด) ไม่ถูกเลื่อน/ไม่ถูกพัก */
const isFinished = (status: string | null) => isDoneStatus(status) || isCancelStatus(status);

export async function PUT(req: NextRequest) {
  try {
    const session = await getSessionContext();
    const user_id = session?.id;
    if (!user_id) {
      return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    }

    // ตรวจ body ก่อน: ค่าผิดรูปแบบจะทำให้วันที่ของทุก task ในโปรเจกต์เพี้ยนในครั้งเดียว
    const parsed = await parseJson(req, reschedulePayload);
    if (!parsed.ok) return parsed.response;
    const { project_id, mode, shift_days, new_end_date } = parsed.data;

    // --- 1. Fetch Project (tasks are loaded below, by id and by code) ---
    let actualProject = await prisma.project.findUnique({
      where: { id: project_id },
    });

    if (!actualProject) {
      // Also try by project_code
      actualProject = await prisma.project.findUnique({
        where: { project_code: project_id },
      });
    }

    if (!actualProject) {
      return NextResponse.json({ status: "error", message: "Project not found" }, { status: 404 });
    }

    if (!session || !(await canEditProject(session, actualProject))) {
      return NextResponse.json(
        { status: "error", message: "Forbidden: You do not have permission to reschedule this project." },
        { status: 403 }
      );
    }

    // รวมงานเก่าที่เก็บ project_id เป็นรหัสโปรเจกต์ด้วย (เดิมตกค้างที่วันเดิม)
    const projectTasks = await prisma.task.findMany({
      where: { project_id: { in: [actualProject.id, actualProject.project_code].filter(Boolean) as string[] } },
    });
    let tasksUpdated = 0;

    // รวมทุกการแก้ไขไว้ใน transaction เดียว: สำเร็จทั้งหมดหรือไม่เปลี่ยนเลย
    // (เดิมอัปเดตทีละแถว ถ้าล้มกลางทาง วันที่จะเพี้ยนไปครึ่งโปรเจกต์)
    const ops: Prisma.PrismaPromise<unknown>[] = [];
    // --- 2. Compute delta and run updates ---
    if (mode === "on_hold") {
      // Change project status to On Hold
      ops.push(prisma.project.update({
        where: { id: actualProject.id },
        data: { status: "On Hold" }
      }));

      // Change all active tasks to On Hold
      for (const task of projectTasks) {
        if (isFinished(task.status)) continue; // skip done/cancel

        ops.push(prisma.task.update({
          where: { id: task.id },
          data: { status: "On Hold" }
        }));
        tasksUpdated++;
      }
    } else {
      // Calculate delta days
      let deltaDays = 0;

      if (mode === "shift_days") {
        deltaDays = shift_days ?? 0;
        if (!Number.isInteger(deltaDays) || deltaDays === 0) {
          return NextResponse.json({ status: "error", message: "shift_days must be a non-zero integer" }, { status: 400 });
        }
      } else if (mode === "set_end_date") {
        if (!new_end_date) {
          return NextResponse.json({ status: "error", message: "new_end_date is required for set_end_date mode" }, { status: 400 });
        }
        const delta = diffDaysYMD(actualProject.end_date, new_end_date);
        if (delta === null) {
          return NextResponse.json({ status: "error", message: "Invalid end dates" }, { status: 400 });
        }
        deltaDays = delta;
        if (deltaDays === 0) {
          return NextResponse.json({ status: "error", message: "New end date is the same as the current end date" }, { status: 400 });
        }
      }

      // Update project start_date and end_date
      const newProjectData: any = {};
      if (actualProject.start_date) {
        newProjectData.start_date = shiftDate(actualProject.start_date, deltaDays);
      }
      if (actualProject.end_date) {
        newProjectData.end_date = mode === "set_end_date" ? new_end_date : shiftDate(actualProject.end_date, deltaDays);
      }

      if (Object.keys(newProjectData).length > 0) {
        ops.push(prisma.project.update({
          where: { id: actualProject.id },
          data: newProjectData
        }));
      }

      // Update tasks (skip Done/Cancel)
      for (const task of projectTasks) {
        if (isFinished(task.status)) continue;

        const newTaskData: any = {};
        if (task.start_date) newTaskData.start_date = shiftDate(task.start_date, deltaDays);
        if (task.due_date) newTaskData.due_date = shiftDate(task.due_date, deltaDays);

        if (Object.keys(newTaskData).length > 0) {
          ops.push(prisma.task.update({
            where: { id: task.id },
            data: newTaskData
          }));
          tasksUpdated++;
        }
      }
    }

    if (ops.length > 0) {
      await prisma.$transaction(ops);
    }

    // คำนวณสถานะงานหลัก/โปรเจกต์ใหม่หลังเลื่อนหรือพักงาน
    await updateProjectAndParentTasks(actualProject.id);

    // --- 3. Log + Revalidate ---
    const ctx = await getSessionContext();
    if (ctx) {
      const modeLabel = mode === "on_hold" ? "Set to On Hold" : mode === "shift_days" ? `Shifted +${shift_days} days` : `New end date: ${new_end_date}`;
      await audit(ctx, {
        action: "RESCHEDULE PROJECT",
        entity_type: "project",
        entity_id: actualProject.id,
        project_id: actualProject.id,
        label: `${actualProject.project_name || actualProject.id} — ${modeLabel}`,
        details: { mode, shift_days, new_end_date },
      });
    }

    invalidateDataCache("projects", "tasks");
    revalidatePath("/projects");
    revalidatePath(`/projects/${actualProject.id}`);

    return NextResponse.json({
      status: "success",
      message: mode === "on_hold"
        ? `Project and ${tasksUpdated} tasks set to On Hold`
        : `Project and ${tasksUpdated} tasks rescheduled`,
      updated_tasks: tasksUpdated,
    });
  } catch (error: unknown) {
    const err = error as Error;
    console.error("PUT /api/projects/reschedule error:", err);
    return NextResponse.json({ status: "error", message: safeErrorMessage(err, "Failed to reschedule project") }, { status: 500 });
  }
}
