import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { safeErrorMessage } from "@/lib/apiError";
import { getSessionContext } from "@/lib/permissions";
import { dependencyCreatePayload, parseJson } from "@/lib/validation";
import { createDependency } from "@/lib/taskDependencyService";
import { invalidateDataCache } from "@/lib/dataCache";

/**
 * POST /api/tasks/dependencies { predecessor_id, successor_id, type?, lag_days? } → { dependency }
 * 403 จัดการงานไม่ได้ · 404 ไม่พบงาน · 422 ผิดกติกา (วน, ข้ามโปรเจกต์, ซ้ำ, งานหลัก/งานย่อย)
 */
export async function POST(req: NextRequest) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    const parsed = await parseJson(req, dependencyCreatePayload);
    if (!parsed.ok) return parsed.response;
    const r = await createDependency(ctx, parsed.data);
    if (!r.ok) return NextResponse.json({ status: "error", message: r.message }, { status: r.status });
    invalidateDataCache("tasks");
    revalidatePath("/", "layout");
    return NextResponse.json({ status: "success", dependency: r.data }, { status: 201 });
  } catch (error: unknown) {
    console.error("POST /api/tasks/dependencies error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to link the tasks") }, { status: 500 });
  }
}
