import { NextRequest, NextResponse } from "next/server";
import { safeErrorMessage } from "@/lib/apiError";
import { getSessionContext } from "@/lib/permissions";
import { listDependencies } from "@/lib/taskDependencyService";

/**
 * ความสัมพันธ์ระหว่างงานของโปรเจกต์ (เฟส 6)
 * GET /api/projects/:id/dependencies → { dependencies[], conflicts[] } · 403 มองไม่เห็นโปรเจกต์ · 404 ไม่พบ
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    const { id } = await params;
    const r = await listDependencies(ctx, decodeURIComponent(id));
    if (!r.ok) return NextResponse.json({ status: "error", message: r.message }, { status: r.status });
    return NextResponse.json({ status: "success", ...r.data }, { headers: { "Cache-Control": "no-store" } });
  } catch (error: unknown) {
    console.error("GET /api/projects/[id]/dependencies error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to load task links") }, { status: 500 });
  }
}
