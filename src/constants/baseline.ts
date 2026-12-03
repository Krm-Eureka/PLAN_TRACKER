/**
 * Baseline (เฟส 5): ค่าคงที่และรูปแบบข้อมูลที่ API ส่งให้หน้าเว็บ
 * Save baseline ครั้งแรกไม่ต้องใส่เหตุผล · Re-baseline ต้องใส่เหตุผลอย่างน้อย BASELINE_REASON_MIN ตัวอักษร
 */
export const BASELINE_REASON_MIN = 5;
export const BASELINE_REASON_MAX = 500;
/** พารามิเตอร์ใน URL ของหน้า Projects: แสดงเฉพาะโปรเจกต์ที่ช้ากว่า baseline */
export const BASELINE_FILTER_PARAM = "baseline";
export const BASELINE_FILTER_BEHIND = "behind";

export type BaselineVersionDto = {
  version: number;
  start_date: string | null;
  end_date: string | null;
  task_count: number;
  reason: string | null;
  set_by_name: string;
  created_at: string;
};

export type BaselineSummaryDto = {
  version: number;
  start_date: string | null;
  end_date: string | null;
  set_at: string | null;
  history: BaselineVersionDto[];
};
