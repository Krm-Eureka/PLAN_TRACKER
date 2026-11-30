import { phaseTagsOf } from "@/constants/phaseTags";
import { formatDateYYYYMMDD } from "@/utils/date";

/**
 * รูปแบบข้อมูลที่ API ส่งกลับ (ให้ทุก endpoint เหมือนกัน)
 *  - วันที่ (ไม่มีเวลา): "YYYY-MM-DD" หรือ "" ถ้าไม่มี
 *  - วันเวลา (created_at/updated_at ฯลฯ): ISO 8601 string
 *  - รายชื่อ id: array (`assignee_ids`) — คงช่องข้อความเดิม (`assignee_id`) ไว้ให้หน้าเว็บเดิม
 *  - เปอร์เซ็นต์: number (`percent`) — คงช่องเดิม (`percent_complete`) ไว้
 */
export function apiDate(v: unknown): string {
  if (v === null || v === undefined || v === "") return "";
  // แปลงไม่ได้ → คืนค่าเดิม (ไม่ทำข้อมูลหาย)
  return formatDateYYYYMMDD(v as string) || String(v);
}

export function apiDateTime(v: unknown): string | null {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return isNaN(d.getTime()) ? null : d.toISOString();
}

export function idList(v: unknown): string[] {
  const arr = Array.isArray(v) ? v : String(v ?? "").split(",");
  return [...new Set(arr.map((x) => String(x).trim()).filter(Boolean))];
}

function pct(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0;
}

export function serializeTask<T extends Record<string, unknown>>(t: T) {
  return {
    ...t,
    start_date: apiDate(t.start_date),
    due_date: apiDate(t.due_date),
    update_date: apiDate(t.update_date),
    assignee_ids: idList(t.assignee_id),
    phase_tags: phaseTagsOf(t.custom_data),
    percent: pct(t.percent_complete),
    created_at: apiDateTime(t.created_at),
    updated_at: apiDateTime(t.updated_at),
  };
}

export function serializeProject<T extends Record<string, unknown>>(p: T) {
  const managers = Array.isArray(p.managers) ? (p.managers as { user_id: string }[]).map((m) => m.user_id) : [];
  const departments = Array.isArray(p.departments)
    ? (p.departments as { department_id: string }[]).map((d) => d.department_id)
    : [];
  return {
    ...p,
    start_date: apiDate(p.start_date),
    end_date: apiDate(p.end_date),
    manager_ids: managers.length ? managers : idList(p.manager_id),
    department_codes: departments.length ? departments : idList(p.department),
    progress_percent: pct(p.progress),
    created_at: apiDateTime(p.created_at),
    updated_at: apiDateTime(p.updated_at),
  };
}

export function serializeIssue<T extends Record<string, unknown>>(i: T) {
  return {
    ...i,
    created_at: apiDateTime(i.created_at),
    updated_at: apiDateTime(i.updated_at),
    acknowledged_at: apiDateTime(i.acknowledged_at),
    resolved_at: apiDateTime(i.resolved_at),
  };
}

export function serializePlan<T extends Record<string, unknown>>(p: T) {
  return {
    ...p,
    start_date: apiDate(p.start_date),
    companion_ids: idList(p.companions),
    created_at: apiDateTime(p.created_at),
    updated_at: apiDateTime(p.updated_at),
  };
}
