import { NextRequest, NextResponse } from "next/server";
import { parseJson, userAccessPayload } from "@/lib/validation";
import { prisma } from "@/lib/prisma";
import { safeErrorMessage } from "@/lib/apiError";
import { requireUserAdmin } from "@/lib/adminGuard";
import { invalidateProjectAccessCache } from "@/lib/permissions";
import { audit } from "@/lib/logger";
import { findAssignableDepartment } from "@/lib/departmentService";
import { invalidateDataCache } from "@/lib/dataCache";

/**
 * กำหนด role / แผนกของผู้ใช้ (แอดมิน) — มีผลภายใน 5 นาที (รอบ refresh ของ session)
 * เปลี่ยน role ของตัวเองไม่ได้ เพื่อกันล็อกตัวเองออก
 */
export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireUserAdmin();
    if ("error" in auth) return auth.error;
    const { id } = await context.params;
    const user = await prisma.user.findUnique({ where: { id } });
    if (!user) return NextResponse.json({ status: "error", message: "User not found" }, { status: 404 });

    const parsed = await parseJson(req, userAccessPayload);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    const data: { role_system?: string; role?: string; department_id?: string | null } = {};

    if (body.role_system !== undefined) {
      const name = String(body.role_system || "").trim();
      const role = await prisma.role.findFirst({ where: { role_name: { equals: name, mode: "insensitive" } } });
      if (!role) return NextResponse.json({ status: "error", message: "Role not found" }, { status: 400 });
      if (id === auth.ctx.id && role.role_name.toLowerCase() !== (user.role_system || "").toLowerCase()) {
        return NextResponse.json({ status: "error", message: "You cannot change your own role" }, { status: 400 });
      }
      data.role_system = role.role_name;
      // คอลัมน์ role เดิม (ยุค Google Sheets) ไม่ได้ใช้ตรวจสิทธิ์ — เขียนให้ตรงกับ role_system เสมอ กันข้อมูลสับสน
      data.role = role.role_name;
    }

    if (body.department_id !== undefined) {
      const code = String(body.department_id || "").trim();
      if (!code) {
        data.department_id = null;
      } else {
        // เลือกได้เฉพาะแผนก/ทีมที่เปิดอยู่ (ไม่ใช่บริษัท/ฝ่าย) — กติกาเดียวกับผังองค์กร
        const dept = await findAssignableDepartment(code);
        if (!dept) return NextResponse.json({ status: "error", message: "Department not found or not selectable" }, { status: 400 });
        data.department_id = dept.department_id;
      }
    }

    const updated = await prisma.user.update({
      where: { id },
      data,
      select: { id: true, role_system: true, department_id: true },
    });
    invalidateProjectAccessCache();
    await audit(auth.ctx, {
      action: "UPDATE USER ACCESS",
      entity_type: "user",
      entity_id: id,
      label: user.email,
      // เก็บค่าก่อน → หลัง (เดิมเก็บแค่ค่าใหม่ ไม่รู้ว่าเปลี่ยนจากอะไร)
      details: {
        ...(data.role_system !== undefined ? { role_system: { from: user.role_system ?? null, to: updated.role_system } } : {}),
        ...(data.department_id !== undefined ? { department_id: { from: user.department_id ?? null, to: updated.department_id } } : {}),
      },
    });
    invalidateDataCache("users");
    return NextResponse.json({ status: "success", data: updated });
  } catch (error: unknown) {
    console.error("PATCH /api/users/[id]/access error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to update user access") }, { status: 500 });
  }
}
