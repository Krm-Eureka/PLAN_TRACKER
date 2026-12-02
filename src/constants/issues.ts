export const MAX_ISSUE_DESCRIPTION_LENGTH = 2500;

export const ISSUE_STATUSES = [
  "Open",
  "In Progress",
  "Resolved",
  "Closed",
] as const;

export type IssueStatus = (typeof ISSUE_STATUSES)[number];

/**
 * สถานะที่ผู้ใช้คนนี้เลือกได้ (กติกาเดียวกับ updateProjectIssueStatus ฝั่ง server)
 *  - ผู้แก้โปรเจกต์ได้: ทุกสถานะ
 *  - ผู้แจ้งที่ไม่มีสิทธิ์แก้โปรเจกต์: สถานะปัจจุบัน + Closed (ยกเลิก) เมื่อยังไม่ปิด
 *  - คนอื่น: เปลี่ยนไม่ได้ (คืนแค่สถานะปัจจุบัน)
 */
export function issueStatusOptions(current: string, perm: { canEdit: boolean; isMine: boolean }): string[] {
  if (perm.canEdit) return [...ISSUE_STATUSES];
  const closed = current === "Resolved" || current === "Closed";
  if (perm.isMine && !closed) return [current, "Closed"];
  return [current];
}
