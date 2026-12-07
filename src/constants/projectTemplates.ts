/**
 * Project Templates (เฟส 4): ขีดจำกัดและรูปแบบข้อมูลที่ API ส่งให้หน้าเว็บ
 * วันในเทมเพลตนับเป็นวันปฏิทิน: วันเริ่มงาน = วันตั้งต้น + start_offset_days, ยาว duration_days วัน
 */
export const TEMPLATE_NAME_MAX = 100;
export const TEMPLATE_DESCRIPTION_MAX = 1000;
export const TEMPLATE_TASK_NAME_MAX = 300;
export const TEMPLATE_TASK_DESCRIPTION_MAX = 2000;
export const TEMPLATE_DAYS_MAX = 3650;
/** ตัวอักษรประเภทในรหัสโปรเจกต์ เช่น M, MD, LA */
export const TEMPLATE_PROJECT_TYPE_RE = /^[A-Z]{1,4}$/;
export const TEMPLATE_PRIORITIES = ["Low", "Medium", "High"] as const;

export type TemplateTaskInput = {
  /** id ชั่วคราวในหน้าแก้ไข — ใช้ผูกงานย่อยกับงานหลัก (parent_key) */
  key: string;
  parent_key: string | null;
  task_name: string;
  description: string | null;
  priority: string | null;
  task_type: string | null;
  phase_tags: string[];
  start_offset_days: number;
  duration_days: number;
};

export type TemplateSummary = {
  id: string;
  name: string;
  description: string | null;
  project_type: string | null;
  is_active: boolean;
  task_count: number;
  creator_name: string;
  updated_at: string;
};

export type TemplateDetail = TemplateSummary & { tasks: (TemplateTaskInput & { id: string })[] };

/** task_limit = งานสูงสุดต่อเทมเพลต (งานหลัก + งานย่อย) ที่แอดมินตั้งไว้ (quota.template_tasks) */
export type TemplateList = { templates: TemplateSummary[]; can_manage: boolean; task_limit: number };
