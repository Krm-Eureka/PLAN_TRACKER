import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { safeErrorMessage } from "@/lib/apiError";
import { getSessionContext } from "@/lib/permissions";
import { cascadeApplyPayload, parseJson } from "@/lib/validation";
import { applyCascade } from "@/lib/taskDependencyService";
import { invalidateDataCache } from "@/lib/dataCache";

/**
 * POST /api/tasks/dependencies/cascade { task_id, signature, reason? } → { moved }
 * เลื่อนงานที่รองานนี้ตามวันที่บันทึกแล้วของงานนี้ · 409 ผลไม่ตรง preview · 403 มีงานที่เลื่อนไม่ได้
 */
export async function POST(req: NextRequest) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    const parsed = await parseJson(req, cascadeApplyPayload);
    if (!parsed.ok) return parsed.response;
    const r = await applyCascade(ctx, parsed.data);
    if (!r.ok) return NextResponse.json({ status: "error", message: r.message }, { status: r.status });
    invalidateDataCache("tasks", "projects");
    revalidatePath("/", "layout");
    return NextResponse.json({ status: "success", ...r.data });
  } catch (error: unknown) {
    console.error("POST /api/tasks/dependencies/cascade error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to shift the tasks") }, { status: 500 });
  }
}
