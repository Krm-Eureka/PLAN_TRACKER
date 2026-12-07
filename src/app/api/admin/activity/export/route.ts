import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { safeErrorMessage } from "@/lib/apiError";
import { requireAuditViewer } from "@/lib/adminGuard";
import { enforceRateLimit } from "@/lib/rateLimitGuard";
import { getQuota } from "@/lib/limitService";
import { auditExportQuery, parseQuery } from "@/lib/validation";
import { exportAuditLogs } from "@/lib/auditLogService";
import { audit } from "@/lib/logger";
import { AUDIT_EXPORT_HEADERS, auditExportRow } from "@/utils/auditExport";
import { csvRow } from "@/utils/csvSafe";
import { todayBangkok } from "@/utils/date";

export const runtime = "nodejs";

/**
 * ดาวน์โหลด Audit Trail ตามตัวกรอง (สูงสุด quota.activity_export_rows แถว ใหม่ → เก่า — แอดมินตั้งได้)
 * GET /api/admin/activity/export?format=csv|xlsx&<ตัวกรอง>
 * การ export ถูกบันทึกเป็น "EXPORT AUDIT LOG" ด้วย
 */
export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuditViewer();
    if ("error" in auth) return auth.error;

    const parsed = parseQuery(new URL(req.url).searchParams, auditExportQuery);
    if (!parsed.ok) return parsed.response;
    const { format, ...filters } = parsed.data;

    const limited = await enforceRateLimit("activity_export", auth.ctx.id);
    if (limited) return limited;

    const { rows, truncated } = await exportAuditLogs(filters, await getQuota("activity_export_rows"));
    await audit(auth.ctx, {
      action: "EXPORT AUDIT LOG",
      entity_type: "system",
      label: `Audit log (${format.toUpperCase()})`,
      details: { format, rows: rows.length, truncated, filters },
    });

    const filename = `activity-log-${todayBangkok()}.${format}`;
    const headers: Record<string, string> = {
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
      "X-Export-Truncated": truncated ? "1" : "0",
    };

    if (format === "xlsx") {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet("Activity log");
      ws.addRow([...AUDIT_EXPORT_HEADERS]);
      ws.getRow(1).font = { bold: true };
      for (const r of rows) ws.addRow(auditExportRow(r));
      ws.columns.forEach((c) => (c.width = 20));
      const buf = await wb.xlsx.writeBuffer();
      return new NextResponse(new Uint8Array(buf as ArrayBuffer), {
        headers: { ...headers, "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
      });
    }

    const body = "﻿" + [csvRow([...AUDIT_EXPORT_HEADERS]), ...rows.map((r) => csvRow(auditExportRow(r)))].join("\r\n");
    return new NextResponse(body, { headers: { ...headers, "Content-Type": "text/csv; charset=utf-8" } });
  } catch (error: unknown) {
    console.error("GET /api/admin/activity/export error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to export activity log") }, { status: 500 });
  }
}
