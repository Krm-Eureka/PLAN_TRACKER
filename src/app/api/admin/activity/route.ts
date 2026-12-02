import { NextRequest, NextResponse } from "next/server";
import { safeErrorMessage } from "@/lib/apiError";
import { requireAuditViewer } from "@/lib/adminGuard";
import { auditListQuery, parseQuery } from "@/lib/validation";
import { auditFilterOptions, listAuditLogs } from "@/lib/auditLogService";

/**
 * Audit Trail ทั้งระบบ (แอดมิน / view_scope GLOBAL)
 * GET /api/admin/activity?from=&to=&actor=&action=&entity=&source=&project=&q=&cursor=&limit=
 * หน้าแรก (ไม่มี cursor) แนบตัวเลือกของตัวกรองมาด้วย
 */
export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuditViewer();
    if ("error" in auth) return auth.error;

    const parsed = parseQuery(new URL(req.url).searchParams, auditListQuery);
    if (!parsed.ok) return parsed.response;
    const { cursor, limit, ...filters } = parsed.data;

    const [page, options] = await Promise.all([
      listAuditLogs(filters, { cursor, limit }),
      cursor ? Promise.resolve(undefined) : auditFilterOptions(),
    ]);
    return NextResponse.json({ status: "success", data: page.data, nextCursor: page.nextCursor, headCursor: page.headCursor, filters: options });
  } catch (error: unknown) {
    console.error("GET /api/admin/activity error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to load activity log") }, { status: 500 });
  }
}
