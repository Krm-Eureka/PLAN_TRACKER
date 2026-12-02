import { prisma } from "@/lib/prisma";
import { ASSIGNABLE_NODE_TYPES } from "@/constants/org";
import { resolveDepartmentCodes } from "@/lib/projectAccessCore";

/**
 * รายชื่อแผนก — ที่เดียวสำหรับทุกหน้า/ทุก API (เดิมเขียน prisma.department.findMany แยกกัน 14 จุด)
 *  - ตัวเลือกให้ผูกคน/โปรเจกต์: เฉพาะ DEPARTMENT / TEAM ที่เปิดอยู่
 *  - จับคู่ค่าเดิม (รหัส / id / ชื่อ): ใช้ทุกโหนด รวมที่ปิดแล้ว (ข้อมูลเก่ายังอ้างถึงได้)
 */

export type DepartmentLight = { id: string; department_id: string; name: string };

const LIGHT_SELECT = { id: true, department_id: true, name: true } as const;

/** ชื่อที่แสดงของแผนก */
export function departmentLabel(d: { name?: string | null; department_id: string } | null | undefined): string {
  return d ? d.name || d.department_id : "";
}

/** แผนก/ทีมที่เลือกได้ (dropdown) เรียงตามลำดับในผังแล้วตามชื่อ */
export function listAssignableDepartments(): Promise<DepartmentLight[]> {
  return prisma.department.findMany({
    where: { is_active: true, node_type: { in: [...ASSIGNABLE_NODE_TYPES] } },
    select: LIGHT_SELECT,
    orderBy: [{ sort_order: "asc" }, { name: "asc" }],
  });
}

/** ทุกโหนด (ใช้จับคู่รหัส/ชื่อเดิม หรือแสดงชื่อของข้อมูลเก่า) */
export function listAllDepartments(): Promise<DepartmentLight[]> {
  return prisma.department.findMany({ select: LIGHT_SELECT, orderBy: { name: "asc" } });
}

/** รหัสแผนกของผู้ใช้ (ตัวเล็ก) จากค่า department_id ที่อาจเป็นรหัส/id/ชื่อแบบเก่า */
export function userDeptCode(raw: string | null | undefined, departments: DepartmentLight[]): string {
  return (resolveDepartmentCodes(raw || "", departments).codes[0] || raw || "").toLowerCase();
}

/** หาแผนกที่ผูกคน/โปรเจกต์ได้จากรหัสหรือ id (null = ไม่มี หรือเป็นบริษัท/ฝ่าย หรือปิดอยู่) */
export function findAssignableDepartment(code: string): Promise<DepartmentLight | null> {
  return prisma.department.findFirst({
    where: { OR: [{ department_id: code }, { id: code }], is_active: true, node_type: { in: [...ASSIGNABLE_NODE_TYPES] } },
    select: LIGHT_SELECT,
  });
}
