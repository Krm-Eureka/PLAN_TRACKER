import { diffDaysYMD, toYMD } from "@/utils/date";

/**
 * Baseline variance (เฟส 5) — นับเป็นวันปฏิทิน (บวก = ช้ากว่าแผน, ลบ = เร็วกว่าแผน)
 *  - new: งานที่เพิ่มหลังตั้ง baseline (ไม่มีวัน baseline)
 *  - no_dates: งานยังไม่มีวันจริงให้เทียบ
 */
export type VarianceState = "new" | "no_dates" | "late" | "early" | "on_track";

export type TaskVariance = {
  state: VarianceState;
  /** วันเริ่มจริง - วันเริ่ม baseline */
  startDays: number | null;
  /** วันจบจริง - วันจบ baseline */
  finishDays: number | null;
};

type TaskDates = {
  start_date?: string | null;
  due_date?: string | null;
  baseline_start_date?: string | null;
  baseline_due_date?: string | null;
};

export function taskVariance(t: TaskDates): TaskVariance {
  const hasBaseline = Boolean(toYMD(t.baseline_start_date) || toYMD(t.baseline_due_date));
  if (!hasBaseline) return { state: "new", startDays: null, finishDays: null };
  const startDays = diffDaysYMD(t.baseline_start_date, t.start_date);
  const finishDays = diffDaysYMD(t.baseline_due_date, t.due_date);
  // วันจบสำคัญที่สุด ไม่มีจึงดูวันเริ่ม
  const key = finishDays ?? startDays;
  if (key === null) return { state: "no_dates", startDays, finishDays };
  return { state: key > 0 ? "late" : key < 0 ? "early" : "on_track", startDays, finishDays };
}

type ProjectDates = {
  end_date?: string | null;
  baseline_end_date?: string | null;
  baseline_version?: number | null;
};

/** วันจบโปรเจกต์ปัจจุบัน - วันจบ baseline; ยังไม่ตั้ง baseline หรืออ่านวันไม่ได้ = null */
export function projectFinishVariance(p: ProjectDates): number | null {
  if (!p.baseline_version) return null;
  return diffDaysYMD(p.baseline_end_date, p.end_date);
}

/** โปรเจกต์ช้ากว่า baseline = วันจบปัจจุบันเลยวันจบ baseline */
export const isBehindBaseline = (p: ProjectDates): boolean => (projectFinishVariance(p) ?? 0) > 0;

/** ข้อความสั้นสำหรับแสดง เช่น "+3d", "-2d", "0d" */
export const formatVarianceDays = (days: number | null): string => (days === null ? "—" : `${days > 0 ? "+" : ""}${days}d`);
