import { NextRequest, NextResponse } from "next/server";
import { safeErrorMessage } from "@/lib/apiError";
import { getSessionContext } from "@/lib/permissions";
import { cascadePreviewPayload, parseJson } from "@/lib/validation";
import { previewCascade } from "@/lib/taskDependencyService";

/**
 * POST /api/tasks/dependencies/preview { task_id, start_date, due_date }
 * → { moves[], blocked_finished[], forbidden[], truncated, signature } (ไม่บันทึกอะไร)
 */
export async function POST(req: NextRequest) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    const parsed = await parseJson(req, cascadePreviewPayload);
    if (!parsed.ok) return parsed.response;
    const r = await previewCascade(ctx, parsed.data);
    if (!r.ok) return NextResponse.json({ status: "error", message: r.message }, { status: r.status });
    return NextResponse.json({ status: "success", ...r.data }, { headers: { "Cache-Control": "no-store" } });
  } catch (error: unknown) {
    console.error("POST /api/tasks/dependencies/preview error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to preview the shift") }, { status: 500 });
  }
}
