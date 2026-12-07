import { NextRequest, NextResponse } from "next/server";
import { safeErrorMessage } from "@/lib/apiError";
import { getSessionContext } from "@/lib/permissions";
import { limitResetPayload, limitUpdatePayload, parseJson } from "@/lib/validation";
import { resetLimit, setLimit } from "@/lib/limitService";

/**
 * PUT /api/admin/limits/:key { value, window_sec?, reason? } — ตั้งค่าใหม่
 * DELETE /api/admin/limits/:key { reason? } — กลับไปใช้ค่าเริ่มต้น
 * Admin / Super Admin เท่านั้น (403) · 404 ไม่รู้จัก key · 400 ค่าหลุดช่วง/ไม่มีอะไรเปลี่ยน
 */
export async function PUT(req: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    const { key } = await params;
    const parsed = await parseJson(req, limitUpdatePayload);
    if (!parsed.ok) return parsed.response;
    const r = await setLimit(ctx, decodeURIComponent(key), parsed.data);
    if (!r.ok) return NextResponse.json({ status: "error", message: r.message }, { status: r.status });
    return NextResponse.json({ status: "success", limit: r.data });
  } catch (error: unknown) {
    console.error("PUT /api/admin/limits error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to save the limit") }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    const { key } = await params;
    let reason: string | null = null;
    if (req.headers.get("content-length") && req.headers.get("content-length") !== "0") {
      const parsed = await parseJson(req, limitResetPayload);
      if (!parsed.ok) return parsed.response;
      reason = parsed.data.reason ?? null;
    }
    const r = await resetLimit(ctx, decodeURIComponent(key), reason);
    if (!r.ok) return NextResponse.json({ status: "error", message: r.message }, { status: r.status });
    return NextResponse.json({ status: "success", limit: r.data });
  } catch (error: unknown) {
    console.error("DELETE /api/admin/limits error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to reset the limit") }, { status: 500 });
  }
}
