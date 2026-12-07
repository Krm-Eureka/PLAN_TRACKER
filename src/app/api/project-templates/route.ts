import { NextRequest, NextResponse } from "next/server";
import { safeErrorMessage } from "@/lib/apiError";
import { getSessionContext } from "@/lib/permissions";
import { parseJson, parseQuery, templateListQuery, templatePayload } from "@/lib/validation";
import { createTemplate, listTemplates } from "@/lib/projectTemplateService";

/**
 * Project Templates
 * GET  /api/project-templates[?include_inactive=1] → { templates, can_manage, task_limit }
 * POST /api/project-templates { name, description, project_type, is_active, tasks[] } → { template }
 *  403 ไม่มีสิทธิ์จัดการเทมเพลต · 409 ชื่อซ้ำ · 422 โครงสร้างงานผิด / เกินจำนวน
 */
export async function GET(req: NextRequest) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    const q = parseQuery(req.nextUrl.searchParams, templateListQuery);
    if (!q.ok) return q.response;

    const r = await listTemplates(ctx, q.data.include_inactive === "1");
    if (!r.ok) return NextResponse.json({ status: "error", message: r.message }, { status: r.status });
    return NextResponse.json({ status: "success", ...r.data }, { headers: { "Cache-Control": "no-store" } });
  } catch (error: unknown) {
    console.error("GET /api/project-templates error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to load templates") }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    const parsed = await parseJson(req, templatePayload);
    if (!parsed.ok) return parsed.response;

    const r = await createTemplate(ctx, parsed.data);
    if (!r.ok) return NextResponse.json({ status: "error", message: r.message, issues: r.issues }, { status: r.status });
    return NextResponse.json({ status: "success", template: r.data }, { status: 201 });
  } catch (error: unknown) {
    console.error("POST /api/project-templates error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to save the template") }, { status: 500 });
  }
}
