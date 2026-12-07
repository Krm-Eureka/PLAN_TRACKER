import { safeErrorMessage } from "@/lib/apiError";
import { NextRequest, NextResponse } from "next/server";
import { getSessionContext } from "@/lib/permissions";
import { authOptions } from "@/app/api/auth/[...nextauth]/route";
import { prisma } from "@/lib/prisma";
import { isTaskNearOverdue } from "@/utils/status";
import { assignedToUserWhere } from "@/lib/taskAssignees";
import { buildNearOverdueNotifications, nearOverdueProjectKeys } from "@/utils/nearOverdue";

export async function GET(req: NextRequest) {
  try {
    const session = await getSessionContext();
    const user_id = session?.id;

    if (!user_id) {
      return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    }

    // Fetch all incomplete tasks for the user
    // (assignee_id is typically stored as a stringified array in this schema, e.g., '["user_id"]')
    const allTasks = await prisma.task.findMany({
      where: {
        ...assignedToUserWhere(user_id),
        due_date: { not: null } // must have a due date
      },
      select: { id: true, project_id: true, task_name: true, task_order: true, status: true, due_date: true },
    });

    // งานที่ใกล้เลยกำหนด (ภายใน 30 นาทีก่อน 09:00 ของวันถัดไป)
    const nearOverdueTasks = allTasks.filter((t) => isTaskNearOverdue(t.status || "To Do", t.due_date, 30));
    if (nearOverdueTasks.length === 0) {
      return NextResponse.json({ status: "success", data: [] });
    }

    // โปรเจกต์ของ task: project_id อาจเป็น Project.id หรือ project_code (ข้อมูลเก่า)
    const keys = nearOverdueProjectKeys(nearOverdueTasks);
    const projects = keys.length
      ? await prisma.project.findMany({
          where: { OR: [{ id: { in: keys } }, { project_code: { in: keys } }] },
          select: { id: true, project_code: true, project_name: true },
        })
      : [];
    const notifications = buildNearOverdueNotifications(nearOverdueTasks, projects);

    return NextResponse.json({ status: "success", data: notifications });
  } catch (error: unknown) {
    const err = error as Error;
    console.error("API error fetching near overdue tasks:", err);
    return NextResponse.json(
      { status: "error", message: safeErrorMessage(err, "Failed to fetch near overdue tasks") },
      { status: 500 }
    );
  }
}
