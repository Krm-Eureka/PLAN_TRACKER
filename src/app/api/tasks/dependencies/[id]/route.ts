import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { safeErrorMessage } from "@/lib/apiError";
import { getSessionContext } from "@/lib/permissions";
import { dependencyUpdatePayload, parseJson } from "@/lib/validation";
import { deleteDependency, updateDependency } from "@/lib/taskDependencyService";
import { invalidateDataCache } from "@/lib/dataCache";

/**
 * PATCH  /api/tasks/dependencies/:id { type?, lag_days?, expected_updated_at? } → { dependency } · 409 มีคนแก้ก่อน
 * DELETE /api/tasks/dependencies/:id → { id }
 */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    const parsed = await parseJson(req, dependencyUpdatePayload);
    if (!parsed.ok) return parsed.response;
    const { id } = await params;
    const r = await updateDependency(ctx, decodeURIComponent(id), parsed.data);
    if (!r.ok) return NextResponse.json({ status: "error", message: r.message }, { status: r.status });
    invalidateDataCache("tasks", "projects");
    revalidatePath("/", "layout");
    return NextResponse.json({ status: "success", dependency: r.data });
  } catch (error: unknown) {
    console.error("PATCH /api/tasks/dependencies/[id] error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to update the link") }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    const { id } = await params;
    const r = await deleteDependency(ctx, decodeURIComponent(id));
    if (!r.ok) return NextResponse.json({ status: "error", message: r.message }, { status: r.status });
    invalidateDataCache("tasks", "projects");
    revalidatePath("/", "layout");
    return NextResponse.json({ status: "success", ...r.data });
  } catch (error: unknown) {
    console.error("DELETE /api/tasks/dependencies/[id] error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to remove the link") }, { status: 500 });
  }
}
