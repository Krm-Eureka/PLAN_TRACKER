import { projectDepartmentCodes, projectManagerIds } from "@/lib/permissions";

type DeptLight = { id: string; department_id: string; department_name?: string | null; name?: string | null };

/**
 * ข้อมูลโปรเจกต์ที่ส่งให้ผู้ที่ "เห็นแค่สรุป" (โปรเจกต์แผนกอื่นในหน้ารายชื่อโปรเจกต์)
 * ตรงกับสิ่งที่ตาราง/การ์ดแสดง: รหัส ชื่อ ลูกค้า สถานะ วันที่ สี ผู้รับผิดชอบ แผนก
 * ไม่ส่ง custom_columns / progress / priority / project_email_update / customer_id / parent ฯลฯ
 */
export function lockedProjectSummary(
  proj: {
    id: string;
    project_code: string | null;
    project_name: string | null;
    client_name: string | null;
    start_date: string | null;
    end_date: string | null;
    color: string | null;
    manager_id?: string | null;
    department?: string | null;
    managers?: { user_id: string }[];
    departments?: { department_id: string }[];
  },
  status: string,
  departments: DeptLight[]
) {
  return {
    id: proj.id,
    project_code: proj.project_code,
    project_name: proj.project_name,
    client_name: proj.client_name,
    status,
    start_date: proj.start_date || "",
    end_date: proj.end_date || "",
    color: proj.color,
    _locked: true as const,
    _managerIds: projectManagerIds(proj),
    _deptCodes: projectDepartmentCodes(proj, departments),
  };
}
