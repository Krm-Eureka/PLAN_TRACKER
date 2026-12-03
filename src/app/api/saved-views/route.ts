import { NextRequest, NextResponse } from "next/server";
import { safeErrorMessage } from "@/lib/apiError";
import { getSessionContext } from "@/lib/permissions";
import { parseJson, parseQuery, savedViewCreatePayload, savedViewListQuery } from "@/lib/validation";
import { createSavedView, listSavedViews } from "@/lib/savedViewService";

/**
 * Saved Views ของหน้าหนึ่ง
 * GET  /api/saved-views?page=projects → { views, default_id, can_share }
 * POST /api/saved-views { page, name, query, visibility, make_default? } → { view }
 *  403 ไม่มีสิทธิ์แชร์ · 409 ชื่อซ้ำ · 422 เกินจำนวนที่กำหนด
 */
export async function GET(req: NextRequest) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    const q = parseQuery(req.nextUrl.searchParams, savedViewListQuery);
    if (!q.ok) return q.response;

    const r = await listSavedViews(ctx, q.data.page);
    if (!r.ok) return NextResponse.json({ status: "error", message: r.message }, { status: r.status });
    return NextResponse.json({ status: "success", ...r.data }, { headers: { "Cache-Control": "no-store" } });
  } catch (error: unknown) {
    console.error("GET /api/saved-views error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to load views") }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    const parsed = await parseJson(req, savedViewCreatePayload);
    if (!parsed.ok) return parsed.response;

    const r = await createSavedView(ctx, parsed.data);
    if (!r.ok) return NextResponse.json({ status: "error", message: r.message }, { status: r.status });
    return NextResponse.json({ status: "success", view: r.data }, { status: 201 });
  } catch (error: unknown) {
    console.error("POST /api/saved-views error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to save the view") }, { status: 500 });
  }
}
