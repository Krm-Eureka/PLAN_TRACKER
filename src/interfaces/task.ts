export interface TaskData {
  id?: string;
  task_id?: string;       // legacy compatibility
  project_id: string;
  project_code?: string;  // legacy compatibility
  task_name: string;
  description?: string;
  assignee_id?: string;   // Comma-separated list of UUIDs
  assignee_name?: string; // Comma-separated list of human-readable names
  assignee?: string;      // legacy compatibility
  owner_email?: string;   // legacy compatibility
  start_date?: string;    // วันที่วางแผนเริ่มงาน
  due_date?: string;      // วันกำหนดเสร็จ (deadline)
  update_date?: string;   // วันที่อัปเดตสถานะล่าสุด (set อัตโนมัติเมื่อ status เปลี่ยน)
  is_delay?: string;      // "TRUE" / "FALSE" — end_date > due_date
  status: string;
  priority?: string;
  // Gantt hierarchy & interactive fields
  task_order?: string;        // e.g. "1", "1.1", "1.1.1" — ลำดับและระดับงาน
  parent_task_id?: string;    // UUID of parent task for sub-task grouping
  percent_complete?: string;  // 0-100 — ความคืบหน้า (กรอกเองหรือคำนวณจาก status)
  /** ผู้ใช้ปัจจุบันแก้ได้ทุกฟิลด์ (PM/หัวหน้า/GLOBAL) — false = แก้ได้แค่สถานะ/%/รายละเอียด (คำนวณฝั่ง server) */
  can_manage?: boolean;
  /** ผู้ใช้ปัจจุบันลบงานนี้ได้ (กติกาเดียวกับ DELETE /api/tasks/[id]) */
  can_delete?: boolean;
  /** Baseline (เฟส 5): วันตามแผนที่ตกลงไว้ — null/ไม่มี = งานใหม่หลังตั้ง baseline */
  baseline_start_date?: string | null;
  baseline_due_date?: string | null;
  /** Dependency (เฟส 6, หน้า Tasks): จำนวนงานที่ต้องรอ / วันเริ่มเร็วกว่าที่ dependency อนุญาต */
  waiting_on?: number;
  date_conflict?: boolean;
  [key: string]: unknown;
}
