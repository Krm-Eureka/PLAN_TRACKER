import { audit, changedFields } from "@/lib/logger";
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
    const body = parsed.data;
    const data: Record<string, string | boolean> = {};
    for (const key of ["view_scope", "project_edit_scope", "task_edit_scope", "user_manage_scope"] as const) {
      if (body[key] !== undefined) {
        const v = toScope(body[key]);
        if (!v) return NextResponse.json({ status: "error", message: `Invalid value for ${key}` }, { status: 400 });
        data[key] = v;
      }
    }

    if (body.can_manage_templates !== undefined) data.can_manage_templates = body.can_manage_templates;
    if (!Object.keys(data).length) return NextResponse.json({ status: "error", message: "Nothing to change" }, { status: 400 });

    const isMyRole = role.role_name.toLowerCase() === (auth.ctx.role_system || "").toLowerCase();
    if (isMyRole && data.user_manage_scope && data.user_manage_scope !== "GLOBAL") {
      return NextResponse.json(
        { status: "error", message: "You cannot remove user management from your own role (you would lose access to this page)" },
        { status: 400 }
      );
    }

    const before = await prisma.role.findUnique({ where: { id } });
    const updated = await prisma.role.update({ where: { id }, data });
    invalidateProjectAccessCache();
    await audit(auth.ctx, {
      action: "UPDATE ROLE",
      entity_type: "role",
      entity_id: id,
      label: updated.role_name,
      details: changedFields((before || {}) as Record<string, unknown>, data as Record<string, unknown>, Object.keys(data)),
    });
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
        { status: "error", message: `${inUse} user(s) still have this role. Move them first.` },
        { status: 409 }
      );
    }
    await prisma.role.delete({ where: { id } });
    // scope ของ role นี้ถูกลบ — ล้าง cache สิทธิ์
    invalidateProjectAccessCache();
    await audit(auth.ctx, { action: "DELETE ROLE", entity_type: "role", entity_id: id, label: role.role_name });
    return NextResponse.json({ status: "success" });
  } catch (error: unknown) {
    console.error("DELETE /api/roles/[id] error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to delete role") }, { status: 500 });
  }
}
