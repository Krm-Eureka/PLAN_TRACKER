import { safeErrorMessage } from "@/lib/apiError";
import { audit } from "@/lib/logger";
import { parseJson, taskReorderPayload } from "@/lib/validation";
import { NextRequest, NextResponse } from "next/server";
import { revalidatePath, revalidateTag } from "next/cache";
import { getSessionContext, canManageTask } from "@/lib/permissions";
import { denyInactive } from "@/lib/adminGuard";
import { prisma } from "@/lib/prisma";
import { invalidateDataCache } from "@/lib/dataCache";

export async function PUT(req: NextRequest) {
  try {
    const ctx = await getSessionContext();
    const denied = denyInactive(ctx);
    // denyInactive คืนค่าเสมอเมื่อไม่มี session (401)
    if (denied || !ctx) return denied as NextResponse;

    const parsed = await parseJson(req, taskReorderPayload);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    const { updates } = body; // Array of { id: string, task_order: string }

    if (!updates || !Array.isArray(updates)) {
      return NextResponse.json({ status: "error", message: "Invalid updates format" }, { status: 400 });
    }

    // Fetch tasks to check permissions
    const taskIds = updates.map(u => u.id);
    const uniqueIds = new Set(taskIds);
    if (uniqueIds.size !== taskIds.length) {
      return NextResponse.json({ status: "error", message: "Duplicate task ids" }, { status: 400 });
    }
    const tasks = await prisma.task.findMany({
      where: { id: { in: taskIds } }
    });
    // ทุก id ต้องมีจริง — เดิม id ที่ไม่มีถูกข้ามการตรวจสิทธิ์ แล้วไปพังใน transaction (500)
    if (tasks.length !== uniqueIds.size) {
      return NextResponse.json({ status: "error", message: "One or more tasks were not found" }, { status: 404 });
    }

    const projectIds = Array.from(new Set(tasks.map(t => t.project_id)));
    const projects = await prisma.project.findMany({
      where: {
        OR: [
          { id: { in: projectIds } },
          { project_code: { in: projectIds } }
        ]
      }
    });

    // Verify permissions for all updates
    for (const task of tasks) {
      const project = projects.find(p => p.id === task.project_id || p.project_code === task.project_id);
      // จัดลำดับ = แก้โครงสร้างแผนงาน ใช้สิทธิ์ระดับ "จัดการ task" (ไม่ใช่แค่อัปเดตความคืบหน้า)
      if (!(await canManageTask(ctx, task, project || undefined))) {
        return NextResponse.json({ status: "error", message: "Forbidden: You do not have permission to reorder one or more tasks." }, { status: 403 });
      }
    }

    // Prepare batch updates (transactions)
    const updatePromises = updates.map(update => {
      return prisma.task.update({
        where: { id: update.id },
        data: { task_order: String(update.task_order) }
      });
    });

    if (updatePromises.length > 0) {
      await prisma.$transaction(updatePromises);
    }

    invalidateDataCache("tasks");
    revalidatePath("/", "layout");

    const changed = updates.filter((u) => {
      const t = tasks.find((x) => x.id === u.id);
      return t && String(t.task_order ?? "") !== String(u.task_order);
    });
    if (changed.length) {
      await audit(ctx, {
        action: "REORDER TASKS",
        entity_type: "task",
        project_id: projects[0]?.id || tasks[0]?.project_id || null,
        label: `${changed.length} task(s)`,
        details: {
          orders: changed.slice(0, 50).map((u) => ({
            id: u.id,
            from: tasks.find((x) => x.id === u.id)?.task_order ?? null,
            to: String(u.task_order),
          })),
        },
      });
    }

    return NextResponse.json({ status: "success", message: "Tasks reordered successfully" });
  } catch (error: unknown) {
    const err = error as Error;
    console.error("PUT /api/tasks/reorder error:", err);
    return NextResponse.json(
      { status: "error", message: safeErrorMessage(err, "Failed to reorder tasks") },
      { status: 500 }
    );
  }
}
