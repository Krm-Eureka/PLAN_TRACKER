import { NextResponse } from "next/server";
import { safeErrorMessage } from "@/lib/apiError";
import { getSessionContext, isActiveContext } from "@/lib/permissions";
import { getOrgPersonCard } from "@/lib/orgService";

/**
 * ข้อมูลบุคคลใน Drawer ของผังบุคลากร — ทุกคนที่บัญชีใช้งานได้
 * GET /api/org/people/:id → { person: { name, position, email, department, org_rank, supervisor, direct_reports, active_tasks } }
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    if (!isActiveContext(ctx)) return NextResponse.json({ status: "error", message: "Forbidden" }, { status: 403 });
    const { id } = await params;
    const r = await getOrgPersonCard(ctx, decodeURIComponent(id));
    if (r === "forbidden") return NextResponse.json({ status: "error", message: "Forbidden" }, { status: 403 });
    if (r === "not_found") return NextResponse.json({ status: "error", message: "Person not found" }, { status: 404 });
    return NextResponse.json({ status: "success", person: r }, { headers: { "Cache-Control": "no-store" } });
  } catch (error: unknown) {
    console.error("GET /api/org/people/[id] error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to load the person") }, { status: 500 });
  }
}
