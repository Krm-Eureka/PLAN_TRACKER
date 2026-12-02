import { NextResponse } from "next/server";
import { safeErrorMessage } from "@/lib/apiError";
import { getSessionContext, isActiveContext } from "@/lib/permissions";
import { getOrgView } from "@/lib/orgService";

/**
 * ผังองค์กรทั้งผัง — ทุกคนที่บัญชีใช้งานได้ดูได้ (บัญชีรออนุมัติไม่ได้)
 * GET /api/org → { nodes, people, can_edit }
 */
export async function GET() {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    if (!isActiveContext(ctx)) return NextResponse.json({ status: "error", message: "Forbidden" }, { status: 403 });

    const view = await getOrgView(ctx);
    return NextResponse.json({ status: "success", ...view }, { headers: { "Cache-Control": "no-store" } });
  } catch (error: unknown) {
    console.error("GET /api/org error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to load the org chart") }, { status: 500 });
  }
}
