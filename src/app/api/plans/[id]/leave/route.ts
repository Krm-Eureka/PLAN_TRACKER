import { safeErrorMessage } from "@/lib/apiError";
import { audit } from "@/lib/logger";
import { NextRequest, NextResponse } from "next/server";
import { getSessionContext } from "@/lib/permissions";
import { authOptions } from "@/app/api/auth/[...nextauth]/route";
import { prisma } from "@/lib/prisma";
import { updatePlanCompanions } from "@/lib/assignmentSync";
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
    if (!foundPlan) {
      return NextResponse.json({ status: "error", message: "Plan not found" }, { status: 404 });
    }

    // ออกจากแผนเท่านั้น — ไม่ถอดออกจากผู้รับผิดชอบงานที่ผูกอยู่
    // (คนนั้นอาจได้รับมอบหมายจาก PM โดยตรง; ถ้าไม่ควรรับงานแล้ว PM ถอดที่งานเอง)
    const change = await updatePlanCompanions(plan_id, (current) =>
      current.filter((c) => c.toLowerCase() !== user_id.toLowerCase())
    );
    if (!change || change.before.length === change.after.length) {
      return NextResponse.json({ status: "success", message: "Already left or not joined" });
    }

    await audit(session!, {
      action: "LEAVE PLAN",
      entity_type: "plan",
      entity_id: plan_id,
      project_id: foundPlan.project_id,
      label: `${foundPlan.start_date || ""} · ${foundPlan.location || ""}`,
      details: { companions: { from: change.before.join(", "), to: change.after.join(", ") } },
    });

    invalidateDataCache("plans");
    return NextResponse.json({ status: "success", message: "Left plan successfully" });
  } catch (error: unknown) {
    const err = error as Error;
    console.error("API error leaving plan:", err);
    return NextResponse.json(
      { status: "error", message: safeErrorMessage(err, "Failed to leave plan") },
      { status: 500 }
    );
  }
}
