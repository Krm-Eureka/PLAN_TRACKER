import { NextResponse } from "next/server";
import { safeErrorMessage } from "@/lib/apiError";
import { getSessionContext } from "@/lib/permissions";
import { listLimits } from "@/lib/limitService";

/** GET /api/admin/limits → { limits } — Admin / Super Admin เท่านั้น */
export async function GET() {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    const r = await listLimits(ctx);
    if (!r.ok) return NextResponse.json({ status: "error", message: r.message }, { status: r.status });
    return NextResponse.json({ status: "success", limits: r.data }, { headers: { "Cache-Control": "no-store" } });
  } catch (error: unknown) {
    console.error("GET /api/admin/limits error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to load limits") }, { status: 500 });
  }
}
