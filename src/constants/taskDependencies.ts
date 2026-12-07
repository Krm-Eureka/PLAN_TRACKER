/**
 * เฟส 6: ความสัมพันธ์ระหว่างงาน
 * FS = งานที่ต้องรอเริ่มได้หลังงานก่อนครบกำหนด · SS = เริ่มได้หลังงานก่อนเริ่ม · lag = วันปฏิทิน (ติดลบ = ซ้อนกันได้)
 */
export const DEPENDENCY_TYPES = ["FS", "SS"] as const;
export type DependencyType = (typeof DEPENDENCY_TYPES)[number];
export const isDependencyType = (v: unknown): v is DependencyType => typeof v === "string" && (DEPENDENCY_TYPES as readonly string[]).includes(v);

export const DEPENDENCY_TYPE_LABEL: Record<DependencyType, string> = {
  FS: "Finish → Start",
  SS: "Start → Start",
};

export const DEPENDENCY_LAG_MIN = -30;
export const DEPENDENCY_LAG_MAX = 365;
/** เลื่อนต่อเนื่องได้ไม่เกินกี่งานต่อครั้ง */
export const DEPENDENCY_CASCADE_MAX = 400;
export const DEPENDENCY_REASON_MAX = 500;

/** dependency ที่ API ส่งให้หน้าเว็บ */
export type TaskDependencyDto = {
  id: string;
  predecessor_id: string;
  successor_id: string;
  type: DependencyType;
  lag_days: number;
  updated_at: string;
};

/** จุดที่วันเริ่มของงานที่ต้องรอเร็วกว่าที่กติกาอนุญาต */
export type DependencyConflictDto = {
  dependency_id: string;
  successor_id: string;
  earliest_start: string;
  actual_start: string;
};

/** งานหนึ่งงานที่จะถูกเลื่อน (preview / ผลการบันทึก) */
export type CascadeMoveDto = {
  task_id: string;
  task_name: string;
  from_start: string;
  from_due: string;
  to_start: string;
  to_due: string;
};

export type CascadePreviewDto = {
  moves: CascadeMoveDto[];
  /** งานที่จบแล้ว (Done/Cancel) ซึ่งไม่เลื่อน แต่จะกลายเป็นจุดขัดกัน */
  blocked_finished: { task_id: string; task_name: string }[];
  /** งานที่ผู้ใช้ไม่มีสิทธิ์เลื่อนวัน */
  forbidden: { task_id: string; task_name: string }[];
  truncated: boolean;
};
