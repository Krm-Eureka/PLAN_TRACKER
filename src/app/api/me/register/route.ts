import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { z } from "zod";
import { v7 as uuidv7 } from "uuid";
import { authOptions } from "@/app/api/auth/[...nextauth]/route";
import { prisma } from "@/lib/prisma";
import { safeErrorMessage } from "@/lib/apiError";
import { parseJson } from "@/lib/validation";
import { isAdminRole, PENDING_ROLE } from "@/lib/roles";

const payload = z.object({
  emp_id: z.string().trim().min(1, "Employee ID is required").max(30),
  name_en: z.string().trim().min(1, "English name is required").max(100),
  name_th: z.string().trim().max(100).optional().default(""),
  nickname: z.string().trim().max(50).optional().default(""),
  position: z.string().trim().max(100).optional().default(""),
  department_id: z.string().trim().min(1, "Choose your department").max(100),
});

async function sessionEmail(): Promise<{ email: string; name: string } | null> {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email?.toLowerCase();
  if (!email) return null;
  const err = (session as { error?: string }).error;
  if (err === "SessionExpired" || err === "GoogleReconnectRequired") return null;
  return { email, name: session?.user?.name || "" };
}

/** Status of the signed-in person's access request + department list for the form. */
export async function GET() {
  try {
    const me = await sessionEmail();
    if (!me) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    const [user, departments] = await Promise.all([
      prisma.user.findUnique({ where: { email: me.email }, select: { role_system: true } }),
      prisma.department.findMany({
        select: { department_id: true, department_name: true, name: true },
        orderBy: { department_name: "asc" },
      }),
    ]);
    return NextResponse.json({
      status: "success",
      data: {
        registered: !!user,
        pending: !!user && String(user.role_system || "").toLowerCase() === PENDING_ROLE,
        suggestedName: me.name,
        departments: departments.map((d) => ({ id: d.department_id, name: d.department_name || d.name || d.department_id })),
      },
    });
  } catch (error: unknown) {
    console.error("GET /api/me/register error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to load") }, { status: 500 });
  }
}

/** Create a pending account for the signed-in person; admins approve by assigning a role. */
export async function POST(req: NextRequest) {
  try {
    const me = await sessionEmail();
    if (!me) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });

    const parsed = await parseJson(req, payload);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;

    if (await prisma.user.findUnique({ where: { email: me.email }, select: { id: true } })) {
      return NextResponse.json({ status: "error", message: "An account already exists for this email" }, { status: 409 });
    }
    if (await prisma.user.findUnique({ where: { emp_id: body.emp_id }, select: { id: true } })) {
      return NextResponse.json({ status: "error", message: "This employee ID is already registered" }, { status: 409 });
    }
    const dept = await prisma.department.findUnique({ where: { department_id: body.department_id }, select: { department_id: true, department_name: true } });
    if (!dept) return NextResponse.json({ status: "error", message: "Department not found" }, { status: 400 });

    const id = uuidv7();
    await prisma.user.create({
      data: {
        id,
        emp_id: body.emp_id,
        email: me.email,
        name_en: body.name_en,
        name_th: body.name_th || body.name_en,
        nickname: body.nickname || null,
        position: body.position || null,
        department_id: dept.department_id,
        role_system: PENDING_ROLE,
      },
    });

    // In-app notification for people who can manage users (no email/LINE)
    const roles = await prisma.role.findMany({ select: { role_name: true, user_manage_scope: true } });
    const managerRoles = new Set(
      roles.filter((r) => String(r.user_manage_scope || "").toUpperCase() === "GLOBAL").map((r) => String(r.role_name).toLowerCase())
    );
    const admins = (await prisma.user.findMany({ select: { id: true, role_system: true } })).filter(
      (u) => u.id !== id && (managerRoles.has(String(u.role_system || "").toLowerCase()) || isAdminRole(u.role_system))
    );
    if (admins.length) {
      await prisma.notification.createMany({
        data: admins.map((a) => ({
          id: uuidv7(),
          user_id: a.id,
          title: "New access request",
          message: `${body.name_en} (${dept.department_name || dept.department_id}) is waiting for a role`,
          link: "/settings",
          type: "access_request",
          is_read: false,
        })),
      });
    }

    return NextResponse.json({ status: "success", message: "Request sent" });
  } catch (error: unknown) {
    console.error("POST /api/me/register error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to send the request") }, { status: 500 });
  }
}
