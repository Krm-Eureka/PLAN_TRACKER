import { NextRequest, NextResponse } from "next/server";
import { safeErrorMessage } from "@/lib/apiError";
import { getSessionContext } from "@/lib/permissions";
import { orgChangeSetPayload, parseJson } from "@/lib/validation";
import { applyOrgChanges } from "@/lib/orgService";
import type { OrgOp } from "@/utils/orgChanges";
import { invalidateDataCache } from "@/lib/dataCache";

/**
 * บันทึกการแก้ผังองค์กรทั้งชุด (แอดมิน / user_manage_scope GLOBAL)
 * POST /api/org/changes { reason?, ops[] } — เหตุผลไม่บังคับ
 *  200 สำเร็จ · 403 ไม่มีสิทธิ์ · 409 มีคนแก้ไปก่อน (ids) · 422 ผิดกติกา (issues) · 400 ข้อมูลไม่ถูกต้อง/ไม่มีอะไรเปลี่ยน
 */
export async function POST(req: NextRequest) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });

    const parsed = await parseJson(req, orgChangeSetPayload);
    if (!parsed.ok) return parsed.response;

    const result = await applyOrgChanges(ctx, { ops: parsed.data.ops as OrgOp[], reason: parsed.data.reason });
    if (result.ok) {
      invalidateDataCache("departments", "users");
      return NextResponse.json({ status: "success", changes: result.changes, created: result.created });
    }

    switch (result.reason) {
      case "forbidden":
        return NextResponse.json({ status: "error", message: "Forbidden" }, { status: 403 });
      case "stale":
        return NextResponse.json(
          { status: "error", message: "Someone else changed the org chart. Reload to see the latest version.", ids: result.ids },
          { status: 409 }
        );
      case "invalid":
        return NextResponse.json(
          { status: "error", message: result.issues.map((i) => i.message).join("; "), issues: result.issues },
          { status: 422 }
        );
      case "no_changes":
        return NextResponse.json({ status: "error", message: "Nothing changed" }, { status: 400 });
    }
  } catch (error: unknown) {
    console.error("POST /api/org/changes error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to save the org chart") }, { status: 500 });
  }
}
