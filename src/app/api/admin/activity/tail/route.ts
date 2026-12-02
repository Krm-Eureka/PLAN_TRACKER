import { NextRequest, NextResponse } from "next/server";
import { safeErrorMessage } from "@/lib/apiError";
import { requireAuditViewer } from "@/lib/adminGuard";
import { auditTailQuery, parseQuery } from "@/lib/validation";
import { tailAuditLogs } from "@/lib/auditLogService";
import { decodeCursor } from "@/utils/cursor";

/**
 * Live tail: รายการที่ใหม่กว่า since (cursor จากรายการล่าสุดที่หน้าเว็บมีอยู่)
 * GET /api/admin/activity/tail?since=<cursor>&<ตัวกรองเดียวกับหน้า list>
 */
export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuditViewer();
    if ("error" in auth) return auth.error;

    const parsed = parseQuery(new URL(req.url).searchParams, auditTailQuery);
    if (!parsed.ok) return parsed.response;
    const { since: sinceRaw, ...filters } = parsed.data;
    const since = decodeCursor(sinceRaw);
    if (!since) return NextResponse.json({ status: "error", message: "Invalid query: since" }, { status: 400 });

    const result = await tailAuditLogs(filters, since);
    return NextResponse.json(
      { status: "success", ...result },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error: unknown) {
    console.error("GET /api/admin/activity/tail error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to load activity log") }, { status: 500 });
  }
}
