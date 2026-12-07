import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { safeErrorMessage } from "@/lib/apiError";
import { getSessionContext } from "@/lib/permissions";
import { applyTemplatePayload, parseJson } from "@/lib/validation";
import { applyTemplateToProject } from "@/lib/projectTemplateService";
import { invalidateDataCache } from "@/lib/dataCache";

/**
 * เพิ่มงานจากเทมเพลตให้โปรเจกต์ที่มีอยู่
 * POST /api/projects/:id/apply-template { template_id, anchor_date? } → { created, anchor }
 *  anchor_date ไม่ส่ง = วันเริ่มโปรเจกต์ · 403 แก้โปรเจกต์ไม่ได้ · 404 ไม่พบ · 422 ไม่มีวันตั้งต้น / เทมเพลตว่าง
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    const parsed = await parseJson(req, applyTemplatePayload);
    if (!parsed.ok) return parsed.response;

    const { id } = await params;
    const r = await applyTemplateToProject(ctx, decodeURIComponent(id), parsed.data);
    if (!r.ok) return NextResponse.json({ status: "error", message: r.message }, { status: r.status });
    invalidateDataCache("projects", "tasks");
    revalidatePath("/", "layout");
    return NextResponse.json({ status: "success", ...r.data });
  } catch (error: unknown) {
    console.error("POST /api/projects/[id]/apply-template error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to add tasks from the template") }, { status: 500 });
  }
}
