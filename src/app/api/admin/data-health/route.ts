import { NextResponse } from "next/server";
import { findParentCycles } from "@/utils/taskTree";
import { prisma } from "@/lib/prisma";
import { safeErrorMessage } from "@/lib/apiError";
import { requireUserAdmin } from "@/lib/adminGuard";
import { resolveDepartmentCodes } from "@/lib/projectAccessCore";
import { getLineQuota } from "@/lib/lineQuota";

/**
 * ตรวจความครบถ้วนของข้อมูล (แอดมิน): แผนกที่จับคู่ไม่ได้, โปรเจกต์ไม่มีผู้รับผิดชอบ/ลูกค้า,
 * ผู้ใช้ไม่มีแผนก/role และโควต้า LINE (อ่านอย่างเดียว ไม่ส่งข้อความ)
 */
export async function GET() {
  try {
    const auth = await requireUserAdmin();
    if ("error" in auth) return auth.error;

    const [projects, departments, users, roles, taskLinks] = await Promise.all([
      prisma.project.findMany({
        where: { project_code: { not: "NONE" } },
        select: {
          id: true,
          project_code: true,
          department: true,
          customer_id: true,
          client_name: true,
          managers: { select: { user_id: true } },
          departments: { select: { department_id: true } },
          manager_id: true,
        },
      }),
      prisma.department.findMany({ select: { id: true, department_id: true, name: true, department_name: true } }),
      prisma.user.findMany({ select: { id: true, email: true, name_th: true, department_id: true, role_system: true } }),
      prisma.role.findMany({ select: { role_name: true } }),
      prisma.task.findMany({
        where: { parent_task_id: { not: null } },
        select: { id: true, parent_task_id: true, task_name: true, project_id: true },
      }),
    ]);

    // งานแม่-ลูกที่วนกัน (ข้อมูลเก่า) — แก้โดยตั้งงานแม่ของงานใดงานหนึ่งในวงให้ว่าง
    const taskById = new Map(taskLinks.map((t) => [t.id, t]));
    const codeOf = new Map(projects.map((p) => [p.id, p.project_code]));
    const taskParentCycles = findParentCycles(taskLinks).map((cycle) => ({
      project: codeOf.get(taskById.get(cycle[0])?.project_id || "") || taskById.get(cycle[0])?.project_id || "",
      tasks: cycle.map((id) => taskById.get(id)?.task_name || id),
    }));

    const unmatchedDepartments = projects
      .filter((p) => p.departments.length === 0)
      .map((p) => ({ project_code: p.project_code, raw: p.department || "", ...resolveDepartmentCodes(p.department || "", departments) }))
      .filter((p) => p.unmatched.length > 0 || p.codes.length === 0)
      .map((p) => ({ project_code: p.project_code, raw: p.raw, unmatched: p.unmatched }));

    const roleNames = new Set(roles.map((r) => r.role_name.toLowerCase()));
    const quota = await getLineQuota().catch(() => null);

    return NextResponse.json({
      status: "success",
      data: {
        projects_total: projects.length,
        projects_without_department: unmatchedDepartments,
        projects_without_manager: projects
          .filter((p) => p.managers.length === 0 && !p.manager_id)
          .map((p) => p.project_code),
        projects_without_customer: projects.filter((p) => !p.customer_id).length,
        users_without_department: users.filter((u) => !u.department_id).map((u) => u.name_th || u.email),
        users_with_unknown_role: users
          .filter((u) => !u.role_system || !roleNames.has(u.role_system.toLowerCase()))
          .map((u) => `${u.name_th || u.email} (${u.role_system || "-"})`),
        task_parent_cycles: taskParentCycles,
        line_quota: quota,
      },
    });
  } catch (error: unknown) {
    console.error("GET /api/admin/data-health error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to check data") }, { status: 500 });
  }
}
