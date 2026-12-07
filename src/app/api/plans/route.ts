import { safeErrorMessage } from "@/lib/apiError";
import { audit } from "@/lib/logger";
import { serializePlan } from "@/lib/serialize";
import { parseJson, planPayload } from "@/lib/validation";
import { NextRequest, NextResponse } from "next/server";
import { getSessionContext, canEditTaskById } from "@/lib/permissions";
import { planVisibility, cleanPlanRefs } from "@/lib/planAccess";
import { addTaskAssignees, splitIds, syncPlanMemberRows } from "@/lib/assignmentSync";
import { authOptions } from "@/app/api/auth/[...nextauth]/route";
import { v7 as uuidv7 } from "uuid";
import { prisma } from "@/lib/prisma";

export async function POST(req: NextRequest) {
  try {
    const session = await getSessionContext();
    const denied = denyInactive(session);
    if (denied) return denied;
    const user_id = session?.id || "";

    if (!user_id) {
      return NextResponse.json({ status: "error", message: "User ID not found in session. Please relogin." }, { status: 401 });
    }

    const parsed = await parseJson(req, planPayload);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    const { start_date, location, duration_days, project_id, plan_detail, task_id, start_time, end_time } = body;

    if (!start_date || !location || !duration_days) {
      return NextResponse.json({ status: "error", message: "Missing required fields" }, { status: 400 });
    }

    // ตรวจ project/task/ผู้ร่วมให้มีอยู่จริงก่อนบันทึก
    const refs = await cleanPlanRefs({ ownerId: user_id, companions: body.companions || "", project_id, task_id });
    if (!refs.ok) {
      return NextResponse.json({ status: "error", message: refs.message }, { status: 400 });
    }
    const companions: string = refs.companions || "";

    // การผูก Plan กับ task จะเพิ่มผู้ร่วมเป็น assignee ของ task → ต้องมีสิทธิ์แก้ task นั้นก่อน
    if (task_id && !(await canEditTaskById(session!, task_id))) {
      return NextResponse.json({ status: "error", message: "Forbidden: You do not have permission to link a plan to this task." }, { status: 403 });
    }

    const newPlanId = uuidv7();

    // สร้างแผน + PlanMember ใน transaction เดียว
    await prisma.$transaction(async (tx) => {
      await tx.plan.create({
        data: {
          id: newPlanId,
          user: user_id ? { connect: { id: user_id } } : undefined,
          project: project_id ? { connect: { id: project_id } } : undefined,
          start_date,
          location,
          duration_days,
          plan_detail: plan_detail || "",
          task: task_id ? { connect: { id: task_id } } : undefined,
          start_time: start_time || "",
          end_time: end_time || "",
          companions: companions || ""
        }
      });
      await syncPlanMemberRows(tx, newPlanId, user_id, companions);
    });

    // If there are companions, send them a notification
    if (companions) {
      const sessionUser = (session as { user?: { name?: string } })?.user?.name || "Someone";
      const compIds = companions.split(",").map((id: string) => id.trim()).filter(Boolean);
      
      const notificationsToCreate = compIds
        .filter((cid: string) => cid !== user_id) // Don't notify self
        .map((cid: string) => ({
          id: uuidv7(),
          user_id: cid,  // createMany uses UncheckedCreateInput (raw IDs only)
          title: "Added to a Plan",
          message: `${sessionUser} has added you to their plan: ${location}`,
          link: "/weekly",
          is_read: false
        }));

      if (notificationsToCreate.length > 0) {
        await prisma.notification.createMany({
          data: notificationsToCreate
        });
      }
    }

    // แผนที่ผูกงาน → เพิ่มเจ้าของ + ผู้ร่วมเป็นผู้รับผิดชอบงาน (ล็อกแถวงาน + sync TaskAssignee)
    let taskAssigneesAdded: string[] = [];
    if (task_id) {
      try {
        taskAssigneesAdded = await addTaskAssignees(task_id, [user_id, ...splitIds(companions)]);
      } catch (taskErr) {
        console.error("Failed to sync task assignees on plan create:", taskErr);
      }
    }

    await audit(session!, {
      action: "CREATE PLAN",
      entity_type: "plan",
      entity_id: newPlanId,
      project_id: project_id || null,
      label: `${start_date} · ${location}`,
      details: { duration_days, companions, task_id: task_id || null, task_assignees_added: taskAssigneesAdded },
    });

    invalidateDataCache("plans", "tasks");
    return NextResponse.json({ status: "success", message: "Plan saved successfully" });

  } catch (error: unknown) {
    const err = error as Error;
    console.error("API error appending plan:", err);
    return NextResponse.json(
      { status: "error", message: safeErrorMessage(err, "Failed to save plan") },
      { status: 500 }
    );
  }
}

import { getMonthPrefixFilter, getPlanMonthWhereClause } from "@/utils/date";
import { denyInactive } from "@/lib/adminGuard";
import { invalidateDataCache } from "@/lib/dataCache";

export async function GET(req: NextRequest) {
  try {
    const session = await getSessionContext();
    const denied = denyInactive(session);
    if (denied) return denied;
    const user_id = session?.id || "";

    if (!user_id) {
      return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const yearStr = searchParams.get("year");
    const monthStr = searchParams.get("month");

    let whereClause: any = {};
    if (yearStr && monthStr) {
      const year = parseInt(yearStr, 10);
      const month = parseInt(monthStr, 10); // 1-12
      if (!isNaN(year) && !isNaN(month)) {
        whereClause = getPlanMonthWhereClause(year, month);
      }
    }

    // Use Prisma to fetch plans and users
    const allPlans = await prisma.plan.findMany({
      where: whereClause
    });
    const users = await prisma.user.findMany({
      select: {
        id: true,
        emp_id: true,
        name_en: true,
        name_th: true,
        email: true,
        department_id: true
      }
    });

    // ไม่ใช่สิทธิ์ทั้งองค์กร: เห็นแผนของคนในแผนกเดียวกัน, แผนของตัวเอง/ที่ร่วมด้วย, และแผนของโปรเจกต์ที่เข้าถึงได้
    const canSee = await planVisibility(session!, users);
    const plans = allPlans.filter(canSee);

    const idToUser: Record<string, typeof users[0]> = {};
    users.forEach((u) => {
      if (u.id) {
        idToUser[String(u.id).trim().toLowerCase()] = u;
      }
    });

    const enrichedPlans = plans.map(p => {
      const cleanUserId = String(p.user_id || "").trim().toLowerCase();
      const user = idToUser[cleanUserId] || {};
      return {
        ...p,
        name: user.name_en || user.name_th || user.email || p.user_id,
        emp_id: user.emp_id || "",
        start_time: p.start_time || "",
        end_time: p.end_time || "",
        companions: p.companions || "",
      };
    });

    return NextResponse.json({ status: "success", data: enrichedPlans.map((p) => serializePlan(p as Record<string, unknown>)) });
  } catch (error: unknown) {
    const err = error as Error;
    console.error("API error fetching plans:", err);
    return NextResponse.json(
      { status: "error", message: safeErrorMessage(err, "Failed to fetch plans") },
      { status: 500 }
    );
  }
}
