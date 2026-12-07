import { addDays, isValidDateStr } from "@/utils/week";
import { TEMPLATE_DAYS_MAX, type TemplateTaskInput } from "@/constants/projectTemplates";

/**
 * Project Templates — คำนวณวัน / แปลงงานจริงเป็นเทมเพลต / ตรวจโครงสร้าง (pure)
 * วันทั้งหมดเป็น "YYYY-MM-DD" นับวันปฏิทิน
 */

const DAY_MS = 86_400_000;
const utc = (d: string) => {
  const [y, m, day] = d.slice(0, 10).split("-").map(Number);
  return Date.UTC(y, m - 1, day);
};
const clampDays = (n: number, min: number) => Math.min(TEMPLATE_DAYS_MAX, Math.max(min, Math.round(n)));

/** จำนวนวันจาก a ถึง b (b - a) */
export function daysBetween(a: string, b: string): number {
  return Math.round((utc(b) - utc(a)) / DAY_MS);
}

/** วันเริ่ม/ครบกำหนดของงานจากเทมเพลต: duration 1 วัน = เริ่มและจบวันเดียวกัน */
export function templateTaskDates(anchor: string, offsetDays: number, durationDays: number): { start_date: string; due_date: string } {
  const start = addDays(anchor, offsetDays);
  return { start_date: start, due_date: addDays(start, Math.max(1, durationDays) - 1) };
}

export type SourceTask = {
  id: string;
  parent_task_id: string | null;
  task_name: string;
  description?: string | null;
  priority?: string | null;
  start_date?: string | null;
  due_date?: string | null;
  task_type?: string | null;
  phase_tags?: string[];
};

/**
 * แปลงงานของโปรเจกต์เป็นงานในเทมเพลต (ตามลำดับที่ส่งมา)
 *  - วันตั้งต้น = วันเริ่มโปรเจกต์ ถ้าไม่มี ใช้วันเริ่มที่เร็วที่สุดของงานที่เลือก
 *  - งานที่ไม่มีวันเริ่ม → เริ่มวันตั้งต้น, ไม่มีวันครบกำหนด → ยาว 1 วัน
 *  - งานย่อยที่ไม่ได้เลือกงานหลักมาด้วย → กลายเป็นงานหลัก; งานย่อยซ้อนลึกกว่า 1 ชั้น → ผูกกับงานหลักบนสุด
 */
export function templateTasksFromProject(tasks: readonly SourceTask[], projectStart?: string | null): TemplateTaskInput[] {
  const starts = tasks.map((t) => t.start_date).filter((d): d is string => isValidDateStr(d)).sort();
  const anchor = isValidDateStr(projectStart) ? projectStart.slice(0, 10) : starts[0];
  const ids = new Set(tasks.map((t) => t.id));
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const topOf = (t: SourceTask): string | null => {
    let cur = t;
    const seen = new Set<string>();
    while (cur.parent_task_id && ids.has(cur.parent_task_id) && !seen.has(cur.id)) {
      seen.add(cur.id);
      cur = byId.get(cur.parent_task_id)!;
    }
    return cur.id === t.id ? null : cur.id;
  };

  // งานหลักก่อน แล้วงานย่อยต่อท้ายงานหลักของตัวเอง (คงลำดับเดิม)
  const tops = tasks.filter((t) => topOf(t) === null);
  const ordered: SourceTask[] = [];
  for (const top of tops) {
    ordered.push(top);
    for (const t of tasks) if (topOf(t) === top.id) ordered.push(t);
  }

  return ordered.map((t) => {
    const start = isValidDateStr(t.start_date) ? t.start_date.slice(0, 10) : null;
    const due = isValidDateStr(t.due_date) ? t.due_date.slice(0, 10) : null;
    const offset = anchor && start ? clampDays(daysBetween(anchor, start), 0) : 0;
    const duration = start && due ? clampDays(daysBetween(start, due) + 1, 1) : 1;
    return {
      key: t.id,
      parent_key: topOf(t),
      task_name: t.task_name.trim(),
      description: t.description?.trim() || null,
      priority: t.priority || null,
      task_type: t.task_type || null,
      phase_tags: t.phase_tags ?? [],
      start_offset_days: offset,
      duration_days: duration,
    };
  });
}

export type TemplateIssue = { index: number; message: string };

/**
 * ตรวจโครงสร้างงานในเทมเพลต: จำนวน (ไม่เกิน taskLimit), parent มีจริงและมาก่อน, งานย่อยได้ 1 ชั้น, key ไม่ซ้ำ
 * taskLimit มาจาก quota.template_tasks (แอดมินตั้งได้)
 */
export function templateTaskIssues(tasks: readonly Pick<TemplateTaskInput, "key" | "parent_key">[], taskLimit: number): TemplateIssue[] {
  const issues: TemplateIssue[] = [];
  if (tasks.length > taskLimit) {
    issues.push({ index: taskLimit, message: `A template can have up to ${taskLimit} tasks (main tasks and subtasks together). This one has ${tasks.length}.` });
  }
  const seen = new Map<string, string | null>();
  tasks.forEach((t, i) => {
    if (seen.has(t.key)) issues.push({ index: i, message: `Task ${i + 1} is listed twice` });
    if (t.parent_key !== null) {
      if (t.parent_key === t.key) issues.push({ index: i, message: `Task ${i + 1} cannot be its own parent` });
      else if (!seen.has(t.parent_key)) issues.push({ index: i, message: `Task ${i + 1} must come after its main task` });
      else if (seen.get(t.parent_key) !== null) issues.push({ index: i, message: `Task ${i + 1}: subtasks can only be one level deep` });
    }
    seen.set(t.key, t.parent_key);
  });
  return issues;
}

/** ชื่อสำหรับกันซ้ำ (ไม่สนตัวพิมพ์/ช่องว่างหัวท้าย) */
export const templateNameKey = (name: string) => name.trim().toLowerCase();

// ---------------------------------------------------------------------------
// แก้รายการงานในหน้าแก้ไขเทมเพลต (pure) — งานหลักเคลื่อนพร้อมงานย่อยของตัวเองเสมอ
// ---------------------------------------------------------------------------
type Row = Pick<TemplateTaskInput, "key" | "parent_key">;

/** ช่วง [start, end) ของ "ก้อน" งาน: งานหลัก = ตัวเอง + งานย่อยที่ตามมา, งานย่อย = ตัวเอง */
function blockRange<T extends Row>(tasks: readonly T[], index: number): [number, number] {
  if (tasks[index].parent_key !== null) return [index, index + 1];
  let end = index + 1;
  while (end < tasks.length && tasks[end].parent_key === tasks[index].key) end++;
  return [index, end];
}

/** เลื่อนงานขึ้น/ลง: งานหลักข้ามทั้งก้อนของงานหลักข้างเคียง, งานย่อยเลื่อนได้เฉพาะในงานหลักเดียวกัน */
export function moveTemplateTask<T extends Row>(tasks: readonly T[], index: number, dir: -1 | 1): T[] {
  const list = [...tasks];
  const t = list[index];
  if (!t) return list;
  if (t.parent_key !== null) {
    const j = index + dir;
    if (!list[j] || list[j].parent_key !== t.parent_key) return list;
    [list[index], list[j]] = [list[j], list[index]];
    return list;
  }
  const [s, e] = blockRange(list, index);
  if (dir === -1) {
    // หาจุดเริ่มของงานหลักก่อนหน้า
    let p = s - 1;
    while (p >= 0 && list[p].parent_key !== null) p--;
    if (p < 0) return list;
    return [...list.slice(0, p), ...list.slice(s, e), ...list.slice(p, s), ...list.slice(e)];
  }
  if (e >= list.length) return list;
  const [, ne] = blockRange(list, e);
  return [...list.slice(0, s), ...list.slice(e, ne), ...list.slice(s, e), ...list.slice(ne)];
}

/** ทำให้เป็นงานย่อยของงานหลักที่อยู่ก่อนหน้า (งานหลักที่มีงานย่อยอยู่แล้วทำไม่ได้ — จะซ้อน 2 ชั้น) */
export function indentTemplateTask<T extends Row>(tasks: readonly T[], index: number): T[] {
  const t = tasks[index];
  if (!t || t.parent_key !== null || index === 0) return [...tasks];
  if (tasks[index + 1]?.parent_key === t.key) return [...tasks];
  let p = index - 1;
  while (p >= 0 && tasks[p].parent_key !== null) p--;
  if (p < 0) return [...tasks];
  return tasks.map((x, i) => (i === index ? { ...x, parent_key: tasks[p].key } : x));
}

/** ยกงานย่อยขึ้นเป็นงานหลัก — ย้ายไปไว้หลังก้อนของงานหลักเดิม */
export function outdentTemplateTask<T extends Row>(tasks: readonly T[], index: number): T[] {
  const t = tasks[index];
  if (!t || t.parent_key === null) return [...tasks];
  const parentIndex = tasks.findIndex((x) => x.key === t.parent_key);
  const [, end] = blockRange(tasks, parentIndex);
  const lifted = { ...t, parent_key: null };
  const rest = tasks.filter((_, i) => i !== index);
  const insertAt = end - 1; // ก้อนสั้นลง 1 เพราะเอาตัวนี้ออก
  return [...rest.slice(0, insertAt), lifted, ...rest.slice(insertAt)];
}

/** ลบงาน — งานหลักลบงานย่อยของตัวเองไปด้วย */
export function removeTemplateTask<T extends Row>(tasks: readonly T[], index: number): T[] {
  if (!tasks[index]) return [...tasks];
  const [s, e] = blockRange(tasks, index);
  return [...tasks.slice(0, s), ...tasks.slice(e)];
}

/** แทรกงานย่อยใหม่ท้ายก้อนของงานหลัก */
export function insertSubtask<T extends Row>(tasks: readonly T[], parentIndex: number, sub: T): T[] {
  const [, e] = blockRange(tasks, parentIndex);
  return [...tasks.slice(0, e), { ...sub, parent_key: tasks[parentIndex].key }, ...tasks.slice(e)];
}

// ---------------------------------------------------------------------------
// ใช้เทมเพลตกับโปรเจกต์ (pure) — สร้างข้อมูลงานจริงจากงานในเทมเพลต
// ---------------------------------------------------------------------------
export type TemplateTaskRow = Pick<
  TemplateTaskInput,
  "parent_key" | "task_name" | "description" | "priority" | "task_type" | "phase_tags" | "start_offset_days" | "duration_days"
> & { key: string };

export type NewTaskFromTemplate = {
  id: string;
  parent_task_id: string | null;
  task_name: string;
  description: string;
  priority: string;
  start_date: string;
  due_date: string;
  task_order: string;
  custom_data: Record<string, unknown>;
};

/** เลขลำดับสูงสุดของงานหลักที่มีอยู่ (task_order "3", "3.1" → 3) */
function maxTopOrder(existing: readonly { parent_task_id: string | null; task_order: string | null }[]): number {
  let max = 0;
  let tops = 0;
  for (const t of existing) {
    if (t.parent_task_id) continue;
    tops++;
    const n = parseInt(String(t.task_order || "").split(".")[0], 10);
    if (Number.isFinite(n) && n > max) max = n;
  }
  return Math.max(max, tops);
}

/**
 * งานที่จะสร้างจากเทมเพลต: วันจากวันตั้งต้น, ลำดับต่อท้ายงานหลักที่มีอยู่ (งานย่อย = "<แม่>.<n>")
 * ไม่ใส่ผู้รับผิดชอบ / สถานะ (ผู้เรียกตั้งเป็น To Do)
 */
export function tasksFromTemplate(
  templateTasks: readonly TemplateTaskRow[],
  anchor: string,
  existing: readonly { parent_task_id: string | null; task_order: string | null }[],
  newId: () => string
): NewTaskFromTemplate[] {
  let top = maxTopOrder(existing);
  const idOf = new Map<string, string>();
  const orderOf = new Map<string, string>();
  const subCount = new Map<string, number>();
  const out: NewTaskFromTemplate[] = [];

  for (const t of templateTasks) {
    const id = newId();
    idOf.set(t.key, id);
    const parentId = t.parent_key ? idOf.get(t.parent_key) ?? null : null;
    let order: string;
    if (parentId && t.parent_key) {
      const n = (subCount.get(t.parent_key) ?? 0) + 1;
      subCount.set(t.parent_key, n);
      order = `${orderOf.get(t.parent_key)}.${n}`;
    } else {
      order = String(++top);
    }
    orderOf.set(t.key, order);

    const custom: Record<string, unknown> = {};
    if (t.task_type) custom.task_type = t.task_type;
    if (t.phase_tags.length) custom.phase_tags = [...t.phase_tags];
    out.push({
      id,
      parent_task_id: parentId,
      task_name: t.task_name,
      description: t.description || "",
      priority: t.priority || "Medium",
      ...templateTaskDates(anchor, t.start_offset_days, t.duration_days),
      task_order: order,
      custom_data: custom,
    });
  }
  return out;
}
