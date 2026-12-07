import { safeErrorMessage } from "@/lib/apiError";
import { NextRequest, NextResponse } from "next/server";
import { getSessionContext } from "@/lib/permissions";
import { denyInactive } from "@/lib/adminGuard";
import { searchVisible } from "@/lib/searchService";
import { enforceRateLimit } from "@/lib/rateLimitGuard";

export async function GET(req: NextRequest) {
  try {
    const ctx = await getSessionContext();
    const denied = denyInactive(ctx);
    // denyInactive คืนค่าเสมอเมื่อไม่มี session (401)
    if (denied || !ctx) return denied as NextResponse;

    const { searchParams } = new URL(req.url);
    const query = (searchParams.get("q") || "").toLowerCase().trim();

    if (!query) {
      return NextResponse.json({ status: "success", data: { projects: [], tasks: [] } });
    }
    const limited = await enforceRateLimit("search", ctx.id);
    if (limited) return limited;

    // สิทธิ์อยู่ใน where ก่อน take แล้วตรวจซ้ำด้วยกฎเดิม (lib/searchService.ts)
    const { projects, tasks } = await searchVisible(ctx, query);

    return NextResponse.json({
      status: "success",
      data: {
        projects,
        tasks,
      },
    });
  } catch (error: unknown) {
    const err = error as Error;
    console.error("API error searching:", err);
    return NextResponse.json(
      { status: "error", message: safeErrorMessage(err, "Failed to search") },
      { status: 500 }
    );
  }
}
