import { NextRequest, NextResponse } from "next/server";
import { parseJson, notificationPrefsPayload } from "@/lib/validation";
import { prisma } from "@/lib/prisma";
import { getSessionContext } from "@/lib/permissions";
import { safeErrorMessage } from "@/lib/apiError";

/** ตั้งค่ารับสรุปปัญหารายวันของตัวเอง (อีเมล / LINE) */
export async function PATCH(req: NextRequest) {
  try {
    const ctx = await getSessionContext();
    if (!ctx?.id) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    const parsed = await parseJson(req, notificationPrefsPayload);
    if (!parsed.ok) return parsed.response;
    const body: any = parsed.data;
    const data: { digest_email?: boolean; digest_line?: boolean } = {};
    if (typeof body.digest_email === "boolean") data.digest_email = body.digest_email;
    if (typeof body.digest_line === "boolean") data.digest_line = body.digest_line;
    const updated = await prisma.user.update({
      where: { id: ctx.id },
      data,
      select: { digest_email: true, digest_line: true },
    });
    return NextResponse.json({ status: "success", data: updated });
  } catch (error: unknown) {
    console.error("PATCH /api/me/notifications error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to save") }, { status: 500 });
  }
}
