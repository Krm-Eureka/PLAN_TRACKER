import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { resolveDepartmentCodes } from "@/lib/projectAccessCore";
import { customerDisplayName } from "@/utils/customerName";
import { listAssignableDepartments } from "@/lib/departmentService";

/**
 * อ่านค่าความสัมพันธ์ของโปรเจกต์จากฟอร์ม (แผนก / ผู้รับผิดชอบหลายคน / ลูกค้า / โปรเจกต์อ้างอิง)
 * และตรวจว่ามีอยู่จริง — ค่าที่ไม่ได้ส่งมา = undefined (คงค่าเดิม)
 */
/**
 * โปรเจกต์ start (หรือโปรเจกต์อ้างอิงของมันต่อขึ้นไป) ชี้กลับมาที่ target หรือไม่
 * ใช้กันการตั้งโปรเจกต์อ้างอิงวนกัน (A → B → A)
 */
async function referencesProject(start: string, target: string): Promise<boolean> {
  const seen = new Set<string>();
  let cur: string | null = start;
  while (cur && !seen.has(cur) && seen.size < 100) {
    if (cur === target) return true;
    seen.add(cur);
    const row: { parent_project_id: string | null } | null = await prisma.project.findUnique({
      where: { id: cur },
      select: { parent_project_id: true },
    });
    cur = row?.parent_project_id ?? null;
  }
  return false;
}

/** selfId = โปรเจกต์ที่กำลังแก้ (ใช้ตรวจโปรเจกต์อ้างอิงวนกลับมาหาตัวเอง) */
export async function resolveProjectRelations(body: Record<string, unknown>, selfId?: string) {
  const result: {
    departmentCodes?: string[];
    unmatchedDepartments?: string[];
    managerIds?: string[];
    customer?: { id: string; display: string } | null;
    parentProjectId?: string | null;
    error?: string;
  } = {};

  if (body.department !== undefined || body.departments !== undefined) {
    // ผูกโปรเจกต์ได้เฉพาะแผนก/ทีมที่เปิดอยู่ — ค่าที่เป็นบริษัท/ฝ่าย/หน่วยที่ปิดแล้วจะถูกรายงานเป็น unmatched
    const departments = await listAssignableDepartments();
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
      else if (selfId && (await referencesProject(p.id, selfId)))
        result.error = "Referenced project cannot point back to this project (circular reference)";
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
