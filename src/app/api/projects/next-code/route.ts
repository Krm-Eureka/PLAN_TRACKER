import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionContext } from "@/lib/permissions";
import { safeErrorMessage } from "@/lib/apiError";
import { buildProjectCode, knownProjectTypes, nextProjectNumber } from "@/utils/projectCode";
import { denyInactive } from "@/lib/adminGuard";

export const dynamic = "force-dynamic";

// เลขลำดับถัดไปของ ปี+ประเภท (นับจากทุกโปรเจกต์ เพราะรหัสต้องไม่ซ้ำทั้งองค์กร)
// ส่งกลับแค่ตัวเลข/รหัสประเภท ไม่ส่งรายชื่อโปรเจกต์ของแผนกอื่น
export async function GET(req: NextRequest) {
  try {
    const ctx = await getSessionContext();
    const denied = denyInactive(ctx);
    if (denied) return denied;
    if (!ctx) {
      return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const year = (searchParams.get("year") || "").trim();
    const type = (searchParams.get("type") || "").trim().toUpperCase();

    const rows = await prisma.project.findMany({ select: { project_code: true } });
    const codes = rows.map((r) => r.project_code || "");

    const types = knownProjectTypes(codes);
    const valid = /^\d{2}$/.test(year) && /^[A-Z]{1,4}$/.test(type);
    const next = valid ? nextProjectNumber(codes, year, type) : null;

    return NextResponse.json({
      status: "success",
      data: {
        types,
        next,
        code: next ? buildProjectCode(year, type, next) : null,
      },
    });
  } catch (error: unknown) {
    console.error("GET /api/projects/next-code error:", error);
    return NextResponse.json(
      { status: "error", message: safeErrorMessage(error, "Failed to get next project code") },
      { status: 500 }
    );
  }
}
