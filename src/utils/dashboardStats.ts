import { TaskData } from "@/interfaces";
import { isDateOverdue, todayBangkok, toYMD } from "@/utils/date";
import { calculateProjectProgress, getTaskStats, isStatusExempt } from "@/utils/status";
import {
  isCancelStatus,
  isDoneStatus,
  isHoldStatus,
  isProgressStatus,
  isReviewStatus,
} from "@/constants/status";

/**
 * ตัวช่วยนับตัวเลขบน Dashboard (pure function ไม่แตะ DB)
 * รับ task "ทั้งหมด" ในขอบเขตที่ผู้ใช้เห็น — ห้ามส่งรายการที่ถูกตัดด้วย take/limit มา
 * ไม่งั้นตัวเลขจะนับไม่ครบ (บั๊กเดิม: นับจาก 100 แถวล่าสุดเท่านั้น)
 */

/** แยก assignee_id ที่เก็บเป็น comma-separated ออกเป็น array (ตัดช่องว่าง/ค่าว่างทิ้ง) */
export function parseAssigneeIds(raw: unknown): string[] {
  if (typeof raw !== "string") return [];
  return raw.split(",").map(s => s.trim()).filter(Boolean);
}

function assigneesOf(task: TaskData): string[] {
  return parseAssigneeIds(task.assignee_id || task.assignee);
}

export interface DepartmentScope {
  /** id ของผู้ใช้ทุกคนในระบบ (ใช้แยกว่า assignee เป็นผู้ใช้จริงหรือค่าค้าง) */
  knownUserIds: ReadonlySet<string>;
  /** id ของผู้ใช้ในแผนกของคนที่ดู */
  deptUserIds: ReadonlySet<string>;
  /** id ของโปรเจกต์ที่เป็นของแผนกนั้น */
  deptProjectIds: ReadonlySet<string>;
}

/**
 * กรอง task ให้เหลือเฉพาะของแผนก (กฎเดิมของหน้า Dashboard)
 * - มี assignee ที่เป็นผู้ใช้จริง → เก็บถ้ามีอย่างน้อยหนึ่งคนอยู่ในแผนก
 * - ไม่มี assignee ที่รู้จัก → เก็บถ้าอยู่ในโปรเจกต์ของแผนก
 */
export function scopeTasksToDepartment<T extends TaskData>(tasks: T[], scope: DepartmentScope): T[] {
  return tasks.filter(t => {
    const known = assigneesOf(t).filter(id => scope.knownUserIds.has(id));
    if (known.length > 0) return known.some(id => scope.deptUserIds.has(id));
    return scope.deptProjectIds.has(t.project_id);
  });
}

export interface TaskStatusBreakdown {
  /** จำนวน task ที่ไม่ใช่ Cancel (ตัวเลขกลางวงกลม) */
  total: number;
  done: number;
  inProgress: number;
  review: number;
  todo: number;
  hold: number;
  overdue: number;
}

/**
 * นับ task แยกตามสถานะสำหรับกราฟ Tasks Status
 * ลำดับการจัดกลุ่มเหมือนเดิม: Done → Hold → Overdue → Review → In Progress → To Do
 * (Cancel ไม่นับรวม) — overdue ใช้เส้นตาย 09:00 น. เวลาไทยของวันถัดจาก due (ไม่ขึ้นกับ timezone เครื่อง)
 */
export function countTaskStatusBreakdown(tasks: TaskData[], now: Date = new Date()): TaskStatusBreakdown {
  const result: TaskStatusBreakdown = { total: 0, done: 0, inProgress: 0, review: 0, todo: 0, hold: 0, overdue: 0 };
  for (const t of tasks) {
    if (isCancelStatus(t.status)) continue;
    result.total++;
    const s = (t.status || "").toLowerCase();
    if (isDoneStatus(t.status)) result.done++;
    else if (isHoldStatus(t.status)) result.hold++;
    else if (s.includes("over") || s.includes("late") || isDateOverdue(t.due_date, now)) result.overdue++;
    else if (isReviewStatus(t.status)) result.review++;
    else if (isProgressStatus(t.status)) result.inProgress++;
    else result.todo++;
  }
  return result;
}

export interface ProjectTaskSummary {
  /** จำนวน task ที่ไม่ใช่ Cancel */
  total: number;
  completed: number;
  /** % ความคืบหน้า (กฎเดียวกับหน้าโปรเจกต์) */
  progress: number;
}

/** สรุปจำนวน task ต่อโปรเจกต์ (ไม่นับ Cancel) — ใช้กับ "x/y tasks" และ progress bar */
export function summarizeTasksByProject(tasks: TaskData[]): Record<string, ProjectTaskSummary> {
  const grouped: Record<string, TaskData[]> = {};
  for (const t of tasks) {
    if (!t.project_id || isCancelStatus(t.status)) continue;
    (grouped[t.project_id] ||= []).push(t);
  }
  const result: Record<string, ProjectTaskSummary> = {};
  for (const [projectId, list] of Object.entries(grouped)) {
    result[projectId] = {
      total: list.length,
      completed: list.filter(t => isDoneStatus(t.status)).length,
      progress: calculateProjectProgress(list),
    };
  }
  return result;
}

export interface UserWorkload {
  activeTasks: number;
  activeProjects: number;
}

export interface WorkloadUser {
  id?: string | null;
  email?: string | null;
  emp_id?: string | null;
}

/** key ของผู้ใช้ในผลลัพธ์ workload (id ก่อน ถ้าไม่มีใช้ email/emp_id) */
export function workloadKey(user: WorkloadUser): string {
  return user.id || user.email || user.emp_id || "";
}

/**
 * นับงานค้างต่อคน: task ที่ยังไม่ Done/Cancel/On Hold (isStatusExempt)
 * จับคู่ assignee ด้วย id, email หรือ emp_id ของผู้ใช้ (เหมือน Team Workload เดิม)
 */
export function countUserWorkload(tasks: TaskData[], users: WorkloadUser[]): Record<string, UserWorkload> {
  const active = tasks
    .filter(t => !isStatusExempt(t.status || ""))
    .map(t => ({ project_id: t.project_id, assignees: new Set(assigneesOf(t)) }));

  const result: Record<string, UserWorkload> = {};
  for (const u of users) {
    const key = workloadKey(u);
    if (!key) continue;
    const ids = [u.id, u.email, u.emp_id].filter((v): v is string => !!v);
    const mine = active.filter(t => ids.some(id => t.assignees.has(id)));
    result[key] = {
      activeTasks: mine.length,
      activeProjects: new Set(mine.map(t => t.project_id).filter(Boolean)).size,
    };
  }
  return result;
}

/**
 * task ที่เลยกำหนดแล้ว (วันที่ due ก่อน "วันนี้ตามเวลาไทย" และไม่อยู่ในสถานะยกเว้น) — ใช้กับกล่อง Needs Attention
 * เทียบเป็นสตริง YYYY-MM-DD ตามเวลาไทย จึงได้ผลเดียวกันทั้ง server (UTC) และเครื่อง dev (UTC+7)
 */
export function selectOverdueTasks<T extends TaskData>(tasks: T[], now: Date = new Date()): T[] {
  const today = todayBangkok(now);
  return tasks.filter(t => {
    if (isStatusExempt(t.status || "")) return false;
    const due = toYMD(t.due_date);
    return due !== "" && due < today;
  });
}

export interface DashboardTaskStats {
  cards: ReturnType<typeof getTaskStats>;
  breakdown: TaskStatusBreakdown;
  byProject: Record<string, ProjectTaskSummary>;
  workload: Record<string, UserWorkload>;
}

/** รวมตัวเลขทุกกล่องของ Dashboard จาก task ชุดเดียวกัน */
export function buildDashboardTaskStats(tasks: TaskData[], users: WorkloadUser[], now: Date = new Date()): DashboardTaskStats {
  return {
    cards: getTaskStats(tasks),
    breakdown: countTaskStatusBreakdown(tasks, now),
    byProject: summarizeTasksByProject(tasks),
    workload: countUserWorkload(tasks, users),
  };
}
