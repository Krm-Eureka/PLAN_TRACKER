/**
 * ฟิลด์ที่ "ผู้รับงานอย่างเดียว" (ไม่ใช่ PM / หัวหน้า / GLOBAL) แก้ไม่ได้
 * ผู้รับงานแก้ได้เฉพาะ status, percent_complete, description
 *
 * ฟอร์มแก้ไขงานส่งทุกช่องมาเสมอ จึงเทียบ "ค่าที่เปลี่ยนจริง" หลัง normalize
 * (วันที่รูปแบบต่างกัน, null กับค่าว่าง, ลำดับผู้รับผิดชอบ, ลำดับ key ของ custom_data ถือว่าเท่ากัน)
 */
import { formatDateYYYYMMDD } from "@/utils/date";
import { sanitizeCustomData } from "@/constants/taskTypes";

type ExistingTask = {
  task_name: string | null;
  assignee_id: string | null;
  start_date: string | null;
  due_date: string | null;
  priority: string | null;
  parent_task_id: string | null;
  custom_data: unknown;
};

export type TaskChangeInput = {
  task_name?: string;
  /** undefined = ไม่ได้ส่งผู้รับผิดชอบมา */
  assigneeIds?: string[];
  start_date?: string;
  due_date?: string;
  priority?: string;
  parent_task_id?: string | null;
  custom_data?: unknown;
};

const text = (v: unknown) => String(v ?? "").trim();
const day = (v: unknown) => (text(v) ? formatDateYYYYMMDD(text(v)) || text(v) : "");
const idSet = (ids: string[]) => [...new Set(ids.map((s) => s.trim().toLowerCase()).filter(Boolean))].sort().join(",");

function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v as Record<string, unknown>)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}

/** รายชื่อฟิลด์ที่ถูกเปลี่ยนจริงและผู้รับงานไม่มีสิทธิ์แก้ ([] = แก้ได้) */
export function restrictedTaskChanges(existing: ExistingTask, input: TaskChangeInput): string[] {
  const out: string[] = [];
  if (input.task_name !== undefined && text(input.task_name) !== text(existing.task_name)) out.push("task_name");
  if (input.assigneeIds !== undefined && idSet(input.assigneeIds) !== idSet(String(existing.assignee_id || "").split(","))) {
    out.push("assignee");
  }
  if (input.start_date !== undefined && day(input.start_date) !== day(existing.start_date)) out.push("start_date");
  if (input.due_date !== undefined && day(input.due_date) !== day(existing.due_date)) out.push("due_date");
  if (input.priority !== undefined && text(input.priority) !== text(existing.priority)) out.push("priority");
  if (input.parent_task_id !== undefined && text(input.parent_task_id) !== text(existing.parent_task_id)) {
    out.push("parent_task");
  }
  if (input.custom_data !== undefined && stable(sanitizeCustomData(input.custom_data)) !== stable(sanitizeCustomData(existing.custom_data))) {
    out.push("custom_data");
  }
  return out;
}
