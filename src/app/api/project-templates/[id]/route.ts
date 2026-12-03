import { NextRequest, NextResponse } from "next/server";
import { safeErrorMessage } from "@/lib/apiError";
import { getSessionContext } from "@/lib/permissions";
import { parseJson, templatePayload } from "@/lib/validation";
import { deleteTemplate, getTemplate, updateTemplate } from "@/lib/projectTemplateService";

/**
 * GET    /api/project-templates/:id → { template } (พร้อมงานทั้งหมด)
 * PUT    /api/project-templates/:id { ...ทั้งชุด } → { template } — แทนที่งานทั้งชุด
 * DELETE /api/project-templates/:id
 */
type Ctx = { params: Promise<{ id: string }> };

const errorResponse = (r: { status: number; message: string; issues?: unknown }) =>
  NextResponse.json({ status: "error", message: r.message, issues: r.issues }, { status: r.status });

export async function GET(_req: NextRequest, { params }: Ctx) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    const r = await getTemplate(ctx, (await params).id);
    if (!r.ok) return errorResponse(r);
    return NextResponse.json({ status: "success", template: r.data }, { headers: { "Cache-Control": "no-store" } });
  } catch (error: unknown) {
    console.error("GET /api/project-templates/[id] error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to load the template") }, { status: 500 });
  }
}

export async function PUT(req: NextRequest, { params }: Ctx) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    const parsed = await parseJson(req, templatePayload);
    if (!parsed.ok) return parsed.response;
    const r = await updateTemplate(ctx, (await params).id, parsed.data);
    if (!r.ok) return errorResponse(r);
    return NextResponse.json({ status: "success", template: r.data });
  } catch (error: unknown) {
    console.error("PUT /api/project-templates/[id] error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to save the template") }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: Ctx) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    const r = await deleteTemplate(ctx, (await params).id);
    if (!r.ok) return errorResponse(r);
    return NextResponse.json({ status: "success", id: r.data.id });
  } catch (error: unknown) {
    console.error("DELETE /api/project-templates/[id] error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to delete the template") }, { status: 500 });
  }
}
