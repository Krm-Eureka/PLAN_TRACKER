import { safeErrorMessage } from "@/lib/apiError";
import { audit, changedFields } from "@/lib/logger";
import { parseJson, planPayload } from "@/lib/validation";
import { NextRequest, NextResponse } from "next/server";
import { getSessionContext, canEditTaskById } from "@/lib/permissions";
import { cleanPlanRefs } from "@/lib/planAccess";
import { addTaskAssignees, splitIds, updatePlanCompanions } from "@/lib/assignmentSync";
import { authOptions } from "@/app/api/auth/[...nextauth]/route";
import { prisma } from "@/lib/prisma";
import { v7 as uuidv7 } from "uuid";
import { denyInactive } from "@/lib/adminGuard";
import { invalidateDataCache } from "@/lib/dataCache";

export async function DELETE(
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

    const foundPlan = await prisma.plan.findUnique({ where: { id: plan_id } });
    if (!foundPlan) {
      return NextResponse.json({ status: "error", message: "Plan not found" }, { status: 404 });
    }

    if (foundPlan.user_id !== user_id) {
      return NextResponse.json({ status: "error", message: "Unauthorized to delete this plan" }, { status: 403 });
    }

    // PlanMember ถูกลบตาม (onDelete: Cascade)
    // ไม่ถอดใครออกจากผู้รับผิดชอบงานที่ผูกอยู่: คนนั้นอาจได้รับมอบหมายจาก PM โดยตรง — ถอดได้ที่งานเท่านั้น
    await prisma.plan.delete({ where: { id: plan_id } });

    await audit(session!, {
      action: "DELETE PLAN",
      entity_type: "plan",
      entity_id: plan_id,
      project_id: foundPlan.project_id,
      label: `${foundPlan.start_date || ""} · ${foundPlan.location || ""}`,
      details: { companions: foundPlan.companions, task_id: foundPlan.task_id, duration_days: foundPlan.duration_days },
    });

    invalidateDataCache("plans");
    return NextResponse.json({ status: "success", message: "Plan deleted successfully" });
  } catch (error: unknown) {
    const err = error as Error;
    console.error("API error deleting plan:", err);
    return NextResponse.json({ status: "error", message: safeErrorMessage(err, "Failed to delete plan") }, { status: 500 });
  }
}

export async function PUT(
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
    const parsed = await parseJson(req, planPayload);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;

    const foundPlan = await prisma.plan.findUnique({ where: { id: plan_id } });
    if (!foundPlan) {
      return NextResponse.json({ status: "error", message: "Plan not found" }, { status: 404 });
    }

    const companionsList = (foundPlan.companions || "").split(",").map((c: string) => c.trim().toLowerCase());
    const isOwner = foundPlan.user_id === user_id;
    const isCompanion = companionsList.includes(user_id.toLowerCase());
    
    if (!isOwner && !isCompanion) {
      return NextResponse.json({ status: "error", message: "Unauthorized to update this plan" }, { status: 403 });
    }

    // ตรวจ project/task/ผู้ร่วมให้มีอยู่จริงก่อนบันทึก
    const refs = await cleanPlanRefs({
      ownerId: foundPlan.user_id || user_id,
      companions: body.companions,
      project_id: body.project_id,
      task_id: body.task_id,
    });
    if (!refs.ok) {
      return NextResponse.json({ status: "error", message: refs.message }, { status: 400 });
    }
    if (refs.companions !== undefined) body.companions = refs.companions;

    const normIds = (v: unknown) =>
      String(v ?? "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean).sort().join(",");

    // ผู้ร่วมแก้รายละเอียดแผนได้ แต่เปลี่ยนรายชื่อผู้ร่วมไม่ได้ (ออกจากแผนเองใช้ปุ่ม Leave)
    if (!isOwner && body.companions !== undefined && normIds(body.companions) !== normIds(foundPlan.companions)) {
      return NextResponse.json(
        { status: "error", message: "เฉพาะเจ้าของแผนที่เปลี่ยนรายชื่อผู้ร่วมได้ หากต้องการออกจากแผนให้กด Leave" },
        { status: 403 }
      );
    }

    // เปลี่ยน task ที่ผูก หรือเปลี่ยนผู้ร่วมของ Plan ที่ผูก task อยู่ → กระทบ assignee ของ task
    // จึงต้องมีสิทธิ์แก้ task ปลายทาง (กันการเพิ่มตัวเองเป็น assignee เพื่อยกระดับสิทธิ์)
    const targetTaskId: string = body.task_id !== undefined ? (body.task_id || "") : (foundPlan.task_id || "");
    const touchesTask =
      (body.task_id !== undefined && (body.task_id || "") !== (foundPlan.task_id || "")) ||
      (body.companions !== undefined && targetTaskId !== "" && normIds(body.companions) !== normIds(foundPlan.companions));
    if (touchesTask && targetTaskId && !(await canEditTaskById(session, targetTaskId))) {
      return NextResponse.json({ status: "error", message: "Forbidden: You do not have permission to change assignees of this task." }, { status: 403 });
    }

    const updateData: any = {};
    if (body.project_id !== undefined) updateData.project = body.project_id ? { connect: { id: body.project_id } } : { disconnect: true };
    if (body.start_date !== undefined) updateData.start_date = body.start_date;
    if (body.location !== undefined) updateData.location = body.location;
    if (body.duration_days !== undefined) updateData.duration_days = body.duration_days;
    if (body.plan_detail !== undefined) updateData.plan_detail = body.plan_detail;
    if (body.task_id !== undefined) updateData.task = body.task_id ? { connect: { id: body.task_id } } : { disconnect: true };
    if (body.start_time !== undefined) updateData.start_time = body.start_time;
    if (body.end_time !== undefined) updateData.end_time = body.end_time;

    if (Object.keys(updateData).length) {
      await prisma.plan.update({
        where: { id: plan_id },
        data: updateData
      });
    }

    // ผู้ร่วม: เขียนแบบล็อกแถว + sync PlanMember (กันสองคนแก้พร้อมกันแล้วชื่อหาย)
    const companionChange =
      body.companions !== undefined
        ? await updatePlanCompanions(plan_id, () => splitIds(body.companions))
        : null;

    const addedCompanions = companionChange
      ? companionChange.after.filter((id) => !companionChange.before.includes(id) && id !== user_id)
      : [];

    if (addedCompanions.length > 0) {
      const sessionUser = (session as { user?: { name?: string } })?.user?.name || "Someone";
      await prisma.notification.createMany({
        data: addedCompanions.map((cid: string) => ({
          id: uuidv7(),
          user_id: cid,
          title: "Added to a Plan",
          message: `${sessionUser} has added you to their plan: ${body.location || foundPlan.location}`,
          link: "/weekly",
          is_read: false,
        })),
      });
    }

    // ผู้ร่วมใหม่ของแผนที่ผูกงาน → เพิ่มเป็นผู้รับผิดชอบงาน (เพิ่มอย่างเดียว ไม่ถอดใครออก)
    let taskAssigneesAdded: string[] = [];
    const currentTaskId = body.task_id !== undefined ? body.task_id : (foundPlan.task_id || "");
    const taskChanged = body.task_id !== undefined && (body.task_id || "") !== (foundPlan.task_id || "");
    // ย้ายไปผูก task ใหม่ → เจ้าของ + ผู้ร่วมทั้งหมดเป็นผู้รับผิดชอบ task ใหม่ (เหมือนตอนสร้างแผน)
    // ไม่เปลี่ยน task → เพิ่มเฉพาะผู้ร่วมที่เพิ่งเพิ่ม
    const toAdd = currentTaskId
      ? taskChanged
        ? [foundPlan.user_id || user_id, ...(companionChange ? companionChange.after : splitIds(foundPlan.companions))]
        : companionChange
          ? companionChange.after.filter((id) => !companionChange.before.includes(id))
          : []
      : [];
    if (currentTaskId && toAdd.length) {
      try {
        taskAssigneesAdded = await addTaskAssignees(currentTaskId, toAdd);
      } catch (e) {
        console.error("Failed to add task assignees on plan update:", e);
      }
    }

    const planChanges = changedFields(foundPlan as unknown as Record<string, unknown>, {
      start_date: body.start_date,
      location: body.location,
      duration_days: body.duration_days,
      plan_detail: body.plan_detail,
      start_time: body.start_time,
      end_time: body.end_time,
      project_id: body.project_id,
      task_id: body.task_id,
    }, ["start_date", "location", "duration_days", "plan_detail", "start_time", "end_time", "project_id", "task_id"]);
    if (companionChange && companionChange.before.join(",") !== companionChange.after.join(",")) {
      planChanges.companions = { from: companionChange.before.join(", "), to: companionChange.after.join(", ") };
    }
    if (Object.keys(planChanges).length || taskAssigneesAdded.length) {
      await audit(session, {
        action: "UPDATE PLAN",
        entity_type: "plan",
        entity_id: plan_id,
        project_id: body.project_id !== undefined ? body.project_id : foundPlan.project_id,
        label: `${body.start_date || foundPlan.start_date || ""} · ${body.location || foundPlan.location || ""}`,
        details: { ...planChanges, ...(taskAssigneesAdded.length ? { task_assignees_added: taskAssigneesAdded } : {}) },
      });
    }

    invalidateDataCache("plans", "tasks");
    return NextResponse.json({ status: "success", message: "Plan updated successfully" });
  } catch (error: unknown) {
    const err = error as Error;
    console.error("API error updating plan:", err);
    return NextResponse.json({ status: "error", message: safeErrorMessage(err, "Failed to update plan") }, { status: 500 });
  }
}
