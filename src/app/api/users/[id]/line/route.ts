import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { safeErrorMessage } from "@/lib/apiError";
import { requireUserAdmin } from "@/lib/adminGuard";
import { parseJson } from "@/lib/validation";
import { linkMainRichMenu, unlinkRichMenu } from "@/lib/lineAccess";
import { audit } from "@/lib/logger";

const payload = z.object({ action: z.enum(["suspend", "unsuspend", "unlink"]) });

/**
 * แอดมินจัดการ LINE ของผู้ใช้:
 *  - suspend:   ระงับ (เก็บการผูกไว้ แต่ใช้คำสั่งไม่ได้ และเชื่อมใหม่เองไม่ได้) → เมนู 2 ปุ่ม
 *  - unsuspend: ปลดระงับ → เมนู 6 ปุ่ม
 *  - unlink:    ยกเลิกการเชื่อม (ผู้ใช้เชื่อมใหม่เองได้) → เมนู 2 ปุ่ม
 * การสลับ rich menu ผิดพลาดได้โดยไม่กระทบสถานะในฐานข้อมูล
 */
export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireUserAdmin();
    if ("error" in auth) return auth.error;
    const { id } = await context.params;
    const parsed = await parseJson(req, payload);
    if (!parsed.ok) return parsed.response;
    const { action } = parsed.data;

    const account = await prisma.lineAccount.findUnique({
      where: { user_id: id },
      include: { user: { select: { email: true } } },
    });
    if (!account) {
      return NextResponse.json({ status: "error", message: "This user has no LINE account linked" }, { status: 404 });
    }

    if (action === "unlink") {
      await prisma.lineAccount.delete({ where: { id: account.id } });
      await unlinkRichMenu(account.line_user_id);
    } else {
      await prisma.lineAccount.update({
        where: { id: account.id },
        data: {
          suspended_at: action === "suspend" ? new Date() : null,
          pending_project_id: null,
          pending_expires_at: null,
        },
      });
      if (action === "suspend") await unlinkRichMenu(account.line_user_id);
      else await linkMainRichMenu(account.line_user_id);
    }

    await audit(auth.ctx, {
      action: `LINE ${action.toUpperCase()}`,
      entity_type: "line",
      entity_id: id,
      label: account.user.email,
      details: { line_display_name: account.display_name, was_suspended: Boolean(account.suspended_at) },
    });

    return NextResponse.json({
      status: "success",
      data: action === "unlink" ? null : { display_name: account.display_name, suspended: action === "suspend" },
    });
  } catch (error: unknown) {
    console.error("PATCH /api/users/[id]/line error:", error);
    return NextResponse.json(
      { status: "error", message: safeErrorMessage(error, "Failed to update LINE access") },
      { status: 500 }
    );
  }
}
