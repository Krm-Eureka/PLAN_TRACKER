import { NextRequest, NextResponse } from "next/server";
import { safeErrorMessage } from "@/lib/apiError";
import { getSessionContext } from "@/lib/permissions";
import { parseJson, savedViewUpdatePayload } from "@/lib/validation";
import { deleteSavedView, updateSavedView } from "@/lib/savedViewService";

/**
 * PATCH  /api/saved-views/:id { name?, query?, visibility? } → { view }
 * DELETE /api/saved-views/:id
 *  แก้/ลบได้เฉพาะเจ้าของ (แอดมินแก้/ลบ view ที่แชร์ของคนอื่นได้) · view ส่วนตัวของคนอื่น = 404
 */
type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Ctx) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    const { id } = await params;
    const parsed = await parseJson(req, savedViewUpdatePayload);
    if (!parsed.ok) return parsed.response;

    const r = await updateSavedView(ctx, id, parsed.data);
    if (!r.ok) return NextResponse.json({ status: "error", message: r.message }, { status: r.status });
    return NextResponse.json({ status: "success", view: r.data });
  } catch (error: unknown) {
    console.error("PATCH /api/saved-views/[id] error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to update the view") }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: Ctx) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    const { id } = await params;

    const r = await deleteSavedView(ctx, id);
    if (!r.ok) return NextResponse.json({ status: "error", message: r.message }, { status: r.status });
    return NextResponse.json({ status: "success", id: r.data.id });
  } catch (error: unknown) {
    console.error("DELETE /api/saved-views/[id] error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to delete the view") }, { status: 500 });
  }
}
