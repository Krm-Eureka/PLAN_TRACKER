import { NextRequest, NextResponse } from "next/server";
import { safeErrorMessage } from "@/lib/apiError";
import { getSessionContext } from "@/lib/permissions";
import { auditHistoryQuery, parseQuery } from "@/lib/validation";
import { entityHistory } from "@/lib/auditLogService";
import { HISTORY_ENTITY_TYPES, type HistoryEntityType } from "@/constants/audit";

/**
 * ประวัติการแก้ไขของโปรเจกต์ / งาน / Issue
 * GET /api/audit/{project|task|issue}/{id}?cursor=&limit=
 * ไม่มีรายการ หรือมองไม่เห็น → 404 (ไม่บอกว่ามีอยู่)
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ entityType: string; entityId: string }> }) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });

    const { entityType, entityId } = await params;
    const id = decodeURIComponent(entityId).trim();
    if (!(HISTORY_ENTITY_TYPES as readonly string[]).includes(entityType) || !id || id.length > 100) {
      return NextResponse.json({ status: "error", message: "Not found" }, { status: 404 });
    }

    const parsed = parseQuery(new URL(req.url).searchParams, auditHistoryQuery);
    if (!parsed.ok) return parsed.response;

    const page = await entityHistory(ctx, entityType as HistoryEntityType, id, parsed.data);
    if (!page) return NextResponse.json({ status: "error", message: "Not found" }, { status: 404 });
    return NextResponse.json({ status: "success", data: page.data, nextCursor: page.nextCursor });
  } catch (error: unknown) {
    console.error("GET /api/audit error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to load history") }, { status: 500 });
  }
}
