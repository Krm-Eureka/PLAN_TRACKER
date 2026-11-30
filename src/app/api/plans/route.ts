import { safeErrorMessage } from "@/lib/apiError";
import { serializePlan } from "@/lib/serialize";
import { parseJson, planPayload } from "@/lib/validation";
import { NextRequest, NextResponse } from "next/server";
import { getSessionContext, canEditTaskById, getRolePermissions, getProjectAccess } from "@/lib/permissions";
import { authOptions } from "@/app/api/auth/[...nextauth]/route";
import { v7 as uuidv7 } from "uuid";
import { prisma } from "@/lib/prisma";

export async function POST(req: NextRequest) {
  try {
    const session = await getSessionContext();
    const user_id = session?.id || "";

    if (!user_id) {
      return NextResponse.json({ status: "error", message: "User ID not found in session. Please relogin." }, { status: 401 });
    }

    const parsed = await parseJson(req, planPayload);
    if (!parsed.ok) return parsed.response;
    const body: any = parsed.data;
    const { start_date, location, duration_days, project_id, plan_detail, task_id, start_time, end_time, companions } = body;

    if (!start_date || !location || !duration_days) {
      return NextResponse.json({ status: "error", message: "Missing required fields" }, { status: 400 });
    }

    // การผูก Plan กับ task จะเพิ่มผู้ร่วมเป็น assignee ของ task → ต้องมีสิทธิ์แก้ task นั้นก่อน
    if (task_id && !(await canEditTaskById(session!, task_id))) {
      return NextResponse.json({ status: "error", message: "Forbidden: You do not have permission to link a plan to this task." }, { status: 403 });
    }

    const newPlanId = uuidv7();

    await prisma.plan.create({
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

    // --- Sync Task Assignees: add plan owner + companions to linked Task ---
    if (task_id) {
      try {
        const task = await prisma.task.findUnique({ where: { id: task_id } });
        if (task) {
          const companionIds = companions
            ? companions.split(",").map((c: string) => c.trim()).filter(Boolean)
            : [];
          const participants = [user_id, ...companionIds];

          let assigneeIds = (task.assignee_id || "").split(",").map((id: string) => id.trim()).filter(Boolean);
          let hasChanges = false;

          participants.forEach((pid: string) => {
            if (!assigneeIds.map((a: string) => a.toLowerCase()).includes(pid.toLowerCase())) {
              assigneeIds.push(pid);
              hasChanges = true;
            }
          });

          if (hasChanges) {
            const users = await prisma.user.findMany({ where: { id: { in: assigneeIds } } });
            const names = assigneeIds.map((id: string) => {
              const u = users.find((u) => u.id === id);
              return u?.name_en || u?.name_th || id;
            });

            await prisma.task.update({
              where: { id: task_id },
              data: {
                assignee_id: assigneeIds.join(", "),
                assignee_name: names.join(", ")
              }
            });
          }
        }
      } catch (taskErr) {
        console.error("Failed to sync task assignees on plan create:", taskErr);
      }
    }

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

export async function GET(req: NextRequest) {
  try {
    const session = await getSessionContext();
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
    let plans = allPlans;
    const perms = await getRolePermissions(session!);
    if (perms.viewScope !== "GLOBAL") {
      const me = users.find((u) => u.id === user_id);
      const myDept = (me?.department_id || session!.department || "").toLowerCase();
      const sameDept = new Set(
        users
          .filter((u) => myDept && (u.department_id || "").toLowerCase() === myDept)
          .map((u) => u.id)
      );
      const [memberships, access] = await Promise.all([
        prisma.planMember.findMany({ where: { user_id }, select: { plan_id: true } }),
        getProjectAccess(session!),
      ]);
      const joined = new Set(memberships.map((m) => m.plan_id));
      plans = allPlans.filter(
        (p) =>
          p.user_id === user_id ||
          joined.has(p.id) ||
          (perms.viewScope === "DEPT" && sameDept.has(p.user_id || "")) ||
          (p.project_id ? access.all || access.ids.has(p.project_id) : false)
      );
    }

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
