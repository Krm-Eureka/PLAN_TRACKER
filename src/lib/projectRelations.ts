import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { resolveDepartmentCodes } from "@/lib/projectAccessCore";
import { customerDisplayName } from "@/utils/customerName";

/**
 * อ่านค่าความสัมพันธ์ของโปรเจกต์จากฟอร์ม (แผนก / ผู้รับผิดชอบหลายคน / ลูกค้า / โปรเจกต์อ้างอิง)
 * และตรวจว่ามีอยู่จริง — ค่าที่ไม่ได้ส่งมา = undefined (คงค่าเดิม)
 */
export async function resolveProjectRelations(body: Record<string, unknown>) {
  const result: {
    departmentCodes?: string[];
    unmatchedDepartments?: string[];
    managerIds?: string[];
    customer?: { id: string; display: string } | null;
    parentProjectId?: string | null;
    error?: string;
  } = {};

  if (body.department !== undefined || body.departments !== undefined) {
    const departments = await prisma.department.findMany({
      select: { id: true, department_id: true, name: true, department_name: true },
    });
    const { codes, unmatched } = resolveDepartmentCodes(body.departments ?? body.department, departments);
    result.departmentCodes = codes;
    result.unmatchedDepartments = unmatched;
  }

  if (body.manager_ids !== undefined || body.manager_id !== undefined) {
    const raw = Array.isArray(body.manager_ids)
      ? body.manager_ids
      : String(body.manager_ids ?? body.manager_id ?? "").split(",");
    const ids = [...new Set(raw.map((x) => String(x).trim()).filter(Boolean))];
    if (ids.length) {
      const found = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true } });
      const ok = new Set(found.map((u) => u.id));
      result.managerIds = ids.filter((id) => ok.has(id)); // คงลำดับที่เลือก: คนแรก = manager_id
    } else {
      result.managerIds = [];
    }
  }

  if (body.customer_id !== undefined) {
    const id = String(body.customer_id || "").trim();
    if (!id) {
      result.customer = null;
    } else {
      const c = await prisma.customer.findUnique({ where: { id } });
      if (!c) result.error = "Selected customer not found";
      else result.customer = { id: c.id, display: customerDisplayName(c) };
    }
  }

  if (body.parent_project_id !== undefined) {
    const id = String(body.parent_project_id || "").trim();
    if (!id) {
      result.parentProjectId = null;
    } else {
      const p = await prisma.project.findFirst({
        where: { OR: [{ id }, { project_code: id }] },
        select: { id: true },
      });
      if (!p) result.error = "Referenced project not found";
      else result.parentProjectId = p.id;
    }
  }

  return result;
}

/** เขียนตาราง ProjectDepartment / ProjectManager ให้ตรงกับที่เลือก (แทนที่ทั้งชุด) */
export async function syncProjectRelations(
  tx: Prisma.TransactionClient,
  projectId: string,
  rel: { departmentCodes?: string[]; managerIds?: string[] }
) {
  if (rel.departmentCodes !== undefined) {
    await tx.projectDepartment.deleteMany({ where: { project_id: projectId } });
    if (rel.departmentCodes.length) {
      await tx.projectDepartment.createMany({
        data: rel.departmentCodes.map((department_id) => ({ project_id: projectId, department_id })),
        skipDuplicates: true,
      });
    }
  }
  if (rel.managerIds !== undefined) {
    await tx.projectManager.deleteMany({ where: { project_id: projectId } });
    if (rel.managerIds.length) {
      await tx.projectManager.createMany({
        data: rel.managerIds.map((user_id) => ({ project_id: projectId, user_id })),
        skipDuplicates: true,
      });
    }
  }
}
