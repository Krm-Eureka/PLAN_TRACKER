import { NextRequest, NextResponse } from "next/server";
import { safeErrorMessage } from "@/lib/apiError";
import { getSessionContext } from "@/lib/permissions";
import { parseJson, savedViewDefaultPayload } from "@/lib/validation";
import { setDefaultSavedView } from "@/lib/savedViewService";

/**
 * ตั้ง / ล้าง view เริ่มต้นของตัวเองในหน้านั้น
 * PUT /api/saved-views/default { page, view_id | null } → { default_id }
 */
export async function PUT(req: NextRequest) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    const parsed = await parseJson(req, savedViewDefaultPayload);
    if (!parsed.ok) return parsed.response;

    const r = await setDefaultSavedView(ctx, parsed.data.page, parsed.data.view_id);
    if (!r.ok) return NextResponse.json({ status: "error", message: r.message }, { status: r.status });
    return NextResponse.json({ status: "success", ...r.data });
  } catch (error: unknown) {
    console.error("PUT /api/saved-views/default error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to set the default view") }, { status: 500 });
  }
}
