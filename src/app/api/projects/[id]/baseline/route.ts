import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { safeErrorMessage } from "@/lib/apiError";
import { getSessionContext } from "@/lib/permissions";
import { baselinePayload, parseJson } from "@/lib/validation";
import { getBaselineSummary, saveBaseline } from "@/lib/baselineService";
import { invalidateDataCache } from "@/lib/dataCache";

/**
 * Baseline ของโปรเจกต์ (เฟส 5)
 * GET  /api/projects/:id/baseline → { baseline: { version, start_date, end_date, set_at, history[] } }
 * POST /api/projects/:id/baseline { reason? } → { version, task_count }
 *  403 ไม่มีสิทธิ์ · 404 ไม่พบ · 409 มีคนตั้งพร้อมกัน · 422 re-baseline ไม่มีเหตุผล
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    const { id } = await params;
    const r = await getBaselineSummary(ctx, decodeURIComponent(id));
    if (!r.ok) return NextResponse.json({ status: "error", message: r.message }, { status: r.status });
    return NextResponse.json({ status: "success", baseline: r.data });
  } catch (error: unknown) {
    console.error("GET /api/projects/[id]/baseline error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to load the baseline") }, { status: 500 });
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    const parsed = await parseJson(req, baselinePayload);
    if (!parsed.ok) return parsed.response;

    const { id } = await params;
    const r = await saveBaseline(ctx, decodeURIComponent(id), parsed.data);
    if (!r.ok) return NextResponse.json({ status: "error", message: r.message }, { status: r.status });
    invalidateDataCache("projects", "tasks");
    revalidatePath("/", "layout");
    return NextResponse.json({ status: "success", ...r.data });
  } catch (error: unknown) {
    console.error("POST /api/projects/[id]/baseline error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to save the baseline") }, { status: 500 });
  }
}
