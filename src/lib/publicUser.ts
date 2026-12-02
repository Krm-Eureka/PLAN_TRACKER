/**
 * ฟิลด์ของ User ที่ส่งให้เบราว์เซอร์ได้ (ทุกคนที่ login เห็นได้)
 * ใช้แสดงชื่อ, เลือกผู้รับผิดชอบ, mention, workload
 *
 * ห้ามส่ง: เบอร์โทร, วันเริ่มงาน, สถานะ DL, การตั้งค่ารับสรุป — ข้อมูลส่วนตัว
 * (ข้อมูลครบของตัวเองดึงผ่าน /api/users ซึ่งคืนแถวของผู้ใช้เองแบบเต็ม)
 */
export const PUBLIC_USER_SELECT = {
  id: true,
  emp_id: true,
  name_th: true,
  name_en: true,
  nickname: true,
  position: true,
  department_id: true,
  division: true,
  email: true,
  role: true,
  role_system: true,
  active_tasks: true,
  color: true,
  created_at: true,
} as const;
