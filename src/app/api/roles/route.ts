import { audit } from "@/lib/logger";
import { NextRequest, NextResponse } from "next/server";
import { parseJson, roleCreatePayload } from "@/lib/validation";
import { v7 as uuidv7 } from "uuid";
import { prisma } from "@/lib/prisma";
import { safeErrorMessage } from "@/lib/apiError";
import { requireUserAdmin, toScope } from "@/lib/adminGuard";

/** รายการ role + จำนวนผู้ใช้ (แอดมิน) */
export async function GET() {
  try {
    const auth = await requireUserAdmin();
    if ("error" in auth) return auth.error;
    const [roles, counts] = await Promise.all([
      prisma.role.findMany({ orderBy: { role_name: "asc" } }),
      prisma.user.groupBy({ by: ["role_system"], _count: { _all: true } }),
    ]);
    const countOf = (name: string) =>
      counts
        .filter((c) => (c.role_system || "").toLowerCase() === name.toLowerCase())
        .reduce((n, c) => n + c._count._all, 0);
    return NextResponse.json({
      status: "success",
      data: roles.map((r) => ({ ...r, user_count: countOf(r.role_name) })),
    });
  } catch (error: unknown) {
    console.error("GET /api/roles error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to load roles") }, { status: 500 });
  }
}

/** สร้าง role ใหม่ (แอดมิน) */
export async function POST(req: NextRequest) {
  try {
    const auth = await requireUserAdmin();
    if ("error" in auth) return auth.error;
    const parsed = await parseJson(req, roleCreatePayload);
    if (!parsed.ok) return parsed.response;
    const body: any = parsed.data;
    const role_name = String(body.role_name || "").replace(/\s+/g, " ").trim().slice(0, 50);
    if (!role_name) return NextResponse.json({ status: "error", message: "Enter a role name" }, { status: 400 });
    const exists = await prisma.role.findFirst({ where: { role_name: { equals: role_name, mode: "insensitive" } } });
    if (exists) return NextResponse.json({ status: "error", message: "A role with this name already exists" }, { status: 409 });

    const role = await prisma.role.create({
      data: {
        id: uuidv7(),
        role_name,
        view_scope: toScope(body.view_scope) || "OWNED",
        project_edit_scope: toScope(body.project_edit_scope) || "OWNED",
        task_edit_scope: toScope(body.task_edit_scope) || "OWNED",
        user_manage_scope: toScope(body.user_manage_scope) || "NONE",
      },
    });
    await audit(auth.ctx, {
      action: "CREATE ROLE",
      entity_type: "role",
      entity_id: role.id,
      label: role.role_name,
      details: { view_scope: role.view_scope, project_edit_scope: role.project_edit_scope, task_edit_scope: role.task_edit_scope, user_manage_scope: role.user_manage_scope },
    });
    return NextResponse.json({ status: "success", data: { ...role, user_count: 0 } }, { status: 201 });
  } catch (error: unknown) {
    console.error("POST /api/roles error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to create role") }, { status: 500 });
  }
}
