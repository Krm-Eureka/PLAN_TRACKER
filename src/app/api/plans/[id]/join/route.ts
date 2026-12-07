import { safeErrorMessage } from "@/lib/apiError";
import { audit } from "@/lib/logger";
import { NextRequest, NextResponse } from "next/server";
import { getSessionContext, canEditTaskById } from "@/lib/permissions";
import { planVisibility } from "@/lib/planAccess";
import { addTaskAssignees, updatePlanCompanions } from "@/lib/assignmentSync";
import { authOptions } from "@/app/api/auth/[...nextauth]/route";
import { prisma } from "@/lib/prisma";
import { v7 as uuidv7 } from "uuid";
import { denyInactive } from "@/lib/adminGuard";
import { invalidateDataCache } from "@/lib/dataCache";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getSessionContext();
    const denied = denyInactive(session);
    if (denied) return denied;
    const user_id = session?.id;
    if (!user_id) {
      return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    }

    const resolvedParams = await params;
    const plan_id = resolvedParams.id;

    // 1. Fetch the plan row
    const foundPlan = await prisma.plan.findUnique({ where: { id: plan_id } });
    // join ได้เฉพาะแผนที่มองเห็นได้ (กติกาเดียวกับหน้า Weekly / GET /api/plans)
    if (!foundPlan || !(await planVisibility(session!))(foundPlan)) {
      return NextResponse.json({ status: "error", message: "Plan not found" }, { status: 404 });
    }

    // 2. Guard: already joined or is the owner
    const companionsList = (foundPlan.companions || "").split(",").map((c: string) => c.trim()).filter(Boolean);
    if (foundPlan.user_id === user_id || companionsList.map((c: string) => c.toLowerCase()).includes(user_id.toLowerCase())) {
      return NextResponse.json({ status: "success", message: "Already joined" });
    }

    // 2.1 Plan ที่ผูกกับ task: join แล้วจะกลายเป็น assignee → ต้องมีสิทธิ์แก้ task นั้นอยู่แล้ว
    if (foundPlan.task_id && !(await canEditTaskById(session!, foundPlan.task_id))) {
      return NextResponse.json({ status: "error", message: "Forbidden: This plan is linked to a task you do not have access to. Ask the plan owner to add you." }, { status: 403 });
    }

    // 3. เพิ่มตัวเองเป็นผู้ร่วม (ล็อกแถว: คนอื่น join พร้อมกันชื่อไม่หาย + sync PlanMember)
    await updatePlanCompanions(plan_id, (current) =>
      current.some((c) => c.toLowerCase() === user_id.toLowerCase()) ? current : [...current, user_id]
    );

    // 4. แผนที่ผูกงาน → เพิ่มเป็นผู้รับผิดชอบงาน (ล็อกแถวงาน + sync TaskAssignee)
    let taskAssigneesAdded: string[] = [];
    if (foundPlan.task_id) {
      try {
        taskAssigneesAdded = await addTaskAssignees(foundPlan.task_id, [user_id]);
      } catch (taskErr) {
        console.error("Failed to sync task assignee on join:", taskErr);
      }
    }

    // 5. Notify the plan owner
    if (foundPlan.user_id) {
      const sessionUser = (session as { user?: { name?: string } })?.user?.name || "Someone";
      const notifId = uuidv7();
      await prisma.notification.create({
        data: {
          id: notifId,
          user: { connect: { id: foundPlan.user_id } },
          title: "New Plan Joiner",
          message: `${sessionUser} has joined your plan: ${foundPlan.location}`,
          link: `/calendar`,
          is_read: false
        }
      });
    }

    await audit(session!, {
      action: "JOIN PLAN",
      entity_type: "plan",
      entity_id: plan_id,
      project_id: foundPlan.project_id,
      label: `${foundPlan.start_date || ""} · ${foundPlan.location || ""}`,
      details: { task_id: foundPlan.task_id, task_assignees_added: taskAssigneesAdded },
    });

    invalidateDataCache("plans", "tasks");
    return NextResponse.json({ status: "success", message: "Joined plan successfully" });
  } catch (error: unknown) {
    const err = error as Error;
    console.error("API error joining plan:", err);
    return NextResponse.json(
      { status: "error", message: safeErrorMessage(err, "Failed to join plan") },
      { status: 500 }
    );
  }
}
