import { NextRequest, NextResponse } from "next/server";
import { parseJson, roleUpdatePayload } from "@/lib/validation";
import { prisma } from "@/lib/prisma";
import { safeErrorMessage } from "@/lib/apiError";
import { requireUserAdmin, toScope } from "@/lib/adminGuard";
import { invalidateProjectAccessCache } from "@/lib/permissions";

/** แก้สิทธิ์ของ role (แอดมิน) — กันตัวเองหลุดสิทธิ์จัดการผู้ใช้ */
export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireUserAdmin();
    if ("error" in auth) return auth.error;
    const { id } = await context.params;
    const role = await prisma.role.findUnique({ where: { id } });
    if (!role) return NextResponse.json({ status: "error", message: "Not found" }, { status: 404 });

    const parsed = await parseJson(req, roleUpdatePayload);
    if (!parsed.ok) return parsed.response;
    const body: any = parsed.data;
    const data: Record<string, string> = {};
    for (const key of ["view_scope", "project_edit_scope", "task_edit_scope", "user_manage_scope"] as const) {
      if (body[key] !== undefined) {
        const v = toScope(body[key]);
        if (!v) return NextResponse.json({ status: "error", message: `ค่า ${key} ไม่ถูกต้อง` }, { status: 400 });
        data[key] = v;
      }
    }

    const isMyRole = role.role_name.toLowerCase() === (auth.ctx.role_system || "").toLowerCase();
    if (isMyRole && data.user_manage_scope && data.user_manage_scope !== "GLOBAL") {
      return NextResponse.json(
        { status: "error", message: "ลดสิทธิ์จัดการผู้ใช้ของ role ตัวเองไม่ได้ (จะเข้าหน้านี้ไม่ได้อีก)" },
        { status: 400 }
      );
    }

    const updated = await prisma.role.update({ where: { id }, data });
    invalidateProjectAccessCache();
    return NextResponse.json({ status: "success", data: updated });
  } catch (error: unknown) {
    console.error("PATCH /api/roles/[id] error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to update role") }, { status: 500 });
  }
}

/** ลบ role ที่ไม่มีผู้ใช้ (แอดมิน) */
export async function DELETE(_req: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireUserAdmin();
    if ("error" in auth) return auth.error;
    const { id } = await context.params;
    const role = await prisma.role.findUnique({ where: { id } });
    if (!role) return NextResponse.json({ status: "error", message: "Not found" }, { status: 404 });
    const inUse = await prisma.user.count({
      where: { role_system: { equals: role.role_name, mode: "insensitive" } },
    });
    if (inUse > 0) {
      return NextResponse.json(
        { status: "error", message: `ยังมีผู้ใช้ ${inUse} คนใน role นี้ ย้ายผู้ใช้ออกก่อน` },
        { status: 409 }
      );
    }
    await prisma.role.delete({ where: { id } });
    return NextResponse.json({ status: "success" });
  } catch (error: unknown) {
    console.error("DELETE /api/roles/[id] error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to delete role") }, { status: 500 });
  }
}
