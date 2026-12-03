import type { Task } from "gantt-task-react";
import type { TaskData } from "@/interfaces";
import { normalizeGanttDates } from "@/utils/date";
import { taskVariance, type TaskVariance } from "@/utils/baseline";

/**
 * แถว baseline บน Gantt (เฟส 5): แท่งสีเทาใต้งานแต่ละงาน แสดงวันตาม baseline
 * id ของแถว = `${taskId}__baseline` — แถวนี้แก้/ลาก/เปิดรายละเอียดไม่ได้ (ทุก handler ต้องข้าม)
 */
export const BASELINE_ROW_SUFFIX = "__baseline";
export const isBaselineRowId = (id: string | null | undefined): boolean => Boolean(id && id.endsWith(BASELINE_ROW_SUFFIX));

export type BaselineInfo = {
  baselineStart: string;
  baselineDue: string;
  variance: TaskVariance;
};
export type BaselineRow = Task & BaselineInfo & { isBaselineRow: true; baselineOf: string };

const GHOST_STYLES = {
  progressColor: "#cbd5e1",
  progressSelectedColor: "#cbd5e1",
  backgroundColor: "#cbd5e1",
  backgroundSelectedColor: "#94a3b8",
};

/** แทรกแถว baseline ต่อจากงานที่มีวัน baseline และแนบ variance ให้งานจริง (ไว้แสดงใน tooltip) */
export function withBaselineRows(items: Task[], taskDataMap: Map<string, TaskData>): Task[] {
  const out: Task[] = [];
  for (const item of items) {
    const data = taskDataMap.get(item.id);
    const bStart = data?.baseline_start_date || "";
    const bDue = data?.baseline_due_date || "";
    if (!data || (!bStart && !bDue)) {
      out.push(item);
      continue;
    }
    const info: BaselineInfo = { baselineStart: bStart, baselineDue: bDue, variance: taskVariance(data) };
    out.push({ ...item, ...info } as Task);
    const { startDate, endDate } = normalizeGanttDates({ start_date: bStart || bDue, due_date: bDue || bStart });
    const ghost: BaselineRow = {
      ...info,
      id: `${item.id}${BASELINE_ROW_SUFFIX}`,
      name: "Baseline",
      type: "task",
      start: startDate,
      end: endDate,
      progress: 0,
      isDisabled: true,
      styles: GHOST_STYLES,
      project: item.project,
      isBaselineRow: true,
      baselineOf: item.id,
    };
    out.push(ghost);
  }
  return out;
}
