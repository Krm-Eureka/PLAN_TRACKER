/**
 * มาตรฐานการแสดงผลสถานะชุดเดียวของทั้งระบบ (Badge, Kanban, Gantt, Timeline, Chart, PDF, Excel)
 * - ชื่อ/ลำดับ/สีของทุกสถานะมาจากไฟล์นี้ที่เดียว ห้าม hardcode สีสถานะในคอมโพเนนต์
 * - ค่าดิบจาก DB (รวมค่าเก่า เช่น "Hold", "Completed") แปลงผ่าน is*Status ใน constants/status.ts
 * - ไฟล์ pure: ไม่มี React / ไอคอน (ไอคอนอยู่ใน components/shared/StatusBadge.tsx)
 */
import {
  isCancelStatus,
  isDoneStatus,
  isHoldStatus,
  isProgressStatus,
  isReviewStatus,
} from "@/constants/status";

export type StatusKey =
  | "todo"
  | "planning"
  | "in_progress"
  | "review"
  | "on_hold"
  | "done"
  | "cancel"
  | "cancelled"
  | "overdue"
  | "open"
  | "resolved"
  | "closed";

export type StatusTone = "slate" | "blue" | "purple" | "amber" | "emerald" | "muted" | "red";

export interface StatusToken {
  label: string;
  tone: StatusTone;
  /** Badge / chip: พื้น + ตัวอักษร + เส้นขอบ (รวม class `border`) */
  badge: string;
  /** สีตัวอักษรอย่างเดียว (ตัวเลือกใน dropdown, ตัวเลขในการ์ด) */
  text: string;
  /** จุด / สี่เหลี่ยมเล็กใน legend, แท่ง progress แบบทึบ */
  dot: string;
  /** พื้นอ่อนของการ์ด / หัวคอลัมน์ Kanban */
  soft: string;
  /** เส้นขอบโทนเดียวกัน */
  border: string;
  /** แถบซ้ายของการ์ด (Team Calendar) */
  accent: string;
  /** แท่ง Timeline: พื้นอ่อน + ขอบ */
  track: string;
  /** สีทึบสำหรับ recharts / Gantt / conic-gradient */
  hex: string;
  /** สีตอนเลือก (Gantt) */
  hexStrong: string;
  /** สีตัวอักษรใน PDF (jsPDF) */
  textRgb: [number, number, number];
  /** สีแท่งใน Excel (ExcelJS ARGB) */
  argb: string;
}

const SLATE = {
  tone: "slate" as const,
  badge: "border bg-slate-100 text-slate-700 border-slate-300",
  text: "text-slate-700",
  dot: "bg-slate-400",
  soft: "bg-slate-100",
  border: "border-slate-300",
  accent: "border-l-slate-400",
  track: "bg-slate-100 border-slate-300",
  hex: "#94a3b8",
  hexStrong: "#64748b",
  textRgb: [51, 65, 85] as [number, number, number],
  argb: "FF94A3B8",
};

const BLUE = {
  tone: "blue" as const,
  badge: "border bg-blue-50 text-blue-700 border-blue-200",
  text: "text-blue-700",
  dot: "bg-blue-500",
  soft: "bg-blue-50",
  border: "border-blue-200",
  accent: "border-l-blue-500",
  track: "bg-blue-100 border-blue-300",
  hex: "#3b82f6",
  hexStrong: "#2563eb",
  textRgb: [29, 78, 216] as [number, number, number],
  argb: "FF3B82F6",
};

const PURPLE = {
  tone: "purple" as const,
  badge: "border bg-purple-50 text-purple-700 border-purple-200",
  text: "text-purple-700",
  dot: "bg-purple-500",
  soft: "bg-purple-50",
  border: "border-purple-200",
  accent: "border-l-purple-500",
  track: "bg-purple-100 border-purple-300",
  hex: "#a855f7",
  hexStrong: "#9333ea",
  textRgb: [126, 34, 206] as [number, number, number],
  argb: "FFA855F7",
};

const AMBER = {
  tone: "amber" as const,
  badge: "border bg-amber-50 text-amber-700 border-amber-200",
  text: "text-amber-700",
  dot: "bg-amber-500",
  soft: "bg-amber-50",
  border: "border-amber-200",
  accent: "border-l-amber-500",
  track: "bg-amber-100 border-amber-300",
  hex: "#f59e0b",
  hexStrong: "#d97706",
  textRgb: [180, 83, 9] as [number, number, number],
  argb: "FFF59E0B",
};

const EMERALD = {
  tone: "emerald" as const,
  badge: "border bg-emerald-50 text-emerald-700 border-emerald-200",
  text: "text-emerald-700",
  dot: "bg-emerald-500",
  soft: "bg-emerald-50",
  border: "border-emerald-200",
  accent: "border-l-emerald-500",
  track: "bg-emerald-100 border-emerald-300",
  hex: "#10b981",
  hexStrong: "#059669",
  textRgb: [4, 120, 87] as [number, number, number],
  argb: "FF10B981",
};

/** ยกเลิก/ปิด: เทาอ่อน + ขอบเส้นประ (แยกจาก To Do ที่เป็นเทาเข้ม ขอบทึบ) */
const MUTED = {
  tone: "muted" as const,
  badge: "border border-dashed bg-slate-50 text-slate-500 border-slate-300",
  text: "text-slate-500",
  dot: "bg-slate-300",
  soft: "bg-slate-50",
  border: "border-slate-200",
  accent: "border-l-slate-300",
  track: "bg-slate-50 border-slate-200",
  hex: "#cbd5e1",
  hexStrong: "#94a3b8",
  textRgb: [100, 116, 139] as [number, number, number],
  argb: "FFCBD5E1",
};

const RED = {
  tone: "red" as const,
  badge: "border bg-red-50 text-red-700 border-red-200",
  text: "text-red-700",
  dot: "bg-red-500",
  soft: "bg-red-50",
  border: "border-red-200",
  accent: "border-l-red-500",
  track: "bg-red-100 border-red-300",
  hex: "#ef4444",
  hexStrong: "#dc2626",
  textRgb: [185, 28, 28] as [number, number, number],
  argb: "FFEF4444",
};

export const STATUS_TOKENS: Record<StatusKey, StatusToken> = {
  todo: { label: "To Do", ...SLATE },
  planning: { label: "Planning", ...SLATE },
  in_progress: { label: "In Progress", ...BLUE },
  review: { label: "Review", ...PURPLE },
  on_hold: { label: "On Hold", ...AMBER },
  done: { label: "Done", ...EMERALD },
  cancel: { label: "Cancel", ...MUTED },
  cancelled: { label: "Cancelled", ...MUTED },
  overdue: { label: "Overdue", ...RED },
  open: { label: "Open", ...RED },
  resolved: { label: "Resolved", ...EMERALD },
  closed: { label: "Closed", ...MUTED },
};

/** ลำดับมาตรฐาน — ใช้กับ dropdown, Kanban, legend, chart */
export const TASK_STATUS_ORDER = ["todo", "in_progress", "review", "on_hold", "done", "cancel"] as const satisfies readonly StatusKey[];
export const PROJECT_STATUS_ORDER = ["planning", "in_progress", "on_hold", "done", "cancelled"] as const satisfies readonly StatusKey[];
export const ISSUE_STATUS_ORDER = ["open", "in_progress", "resolved", "closed"] as const satisfies readonly StatusKey[];
/** ลำดับใน legend/กราฟสรุปงาน (Overdue แยกออกจากสถานะที่ยังไม่จบ) */
export const TASK_CHART_ORDER = ["done", "in_progress", "review", "todo", "on_hold", "overdue", "cancel"] as const satisfies readonly StatusKey[];

/** ค่าที่บันทึกลง DB ของ task (ตรงกับ normalizeTaskStatus) */
export const TASK_STATUS_VALUES = TASK_STATUS_ORDER.map((k) => STATUS_TOKENS[k].label);
export const PROJECT_STATUS_VALUES = PROJECT_STATUS_ORDER.map((k) => STATUS_TOKENS[k].label);

const isPlanning = (s: string) => s.includes("plan");
const isExempt = (s: string) => isDoneStatus(s) || isCancelStatus(s) || isHoldStatus(s);

/**
 * สถานะ task → key มาตรฐาน
 * Overdue ใช้ได้เฉพาะงานที่ยังไม่จบ (Done / Cancel / On Hold ไม่เป็น Overdue)
 */
export function taskStatusKey(raw: string | null | undefined, overdue = false): StatusKey {
  const s = String(raw || "");
  if (overdue && !isExempt(s)) return "overdue";
  if (isDoneStatus(s)) return "done";
  if (isCancelStatus(s)) return "cancel";
  if (isHoldStatus(s)) return "on_hold";
  if (isReviewStatus(s)) return "review";
  if (isProgressStatus(s)) return "in_progress";
  return "todo";
}

/** สถานะโปรเจกต์ → key มาตรฐาน (ค่าว่าง / ไม่รู้จัก = Planning) */
export function projectStatusKey(raw: string | null | undefined, overdue = false): StatusKey {
  const s = String(raw || "");
  if (overdue && !isExempt(s)) return "overdue";
  if (isDoneStatus(s)) return "done";
  if (isCancelStatus(s)) return "cancelled";
  if (isHoldStatus(s)) return "on_hold";
  if (isProgressStatus(s)) return "in_progress";
  return "planning";
}

/** สถานะ issue → key มาตรฐาน (ไม่รู้จัก = Open) */
export function issueStatusKey(raw: string | null | undefined): StatusKey {
  const s = String(raw || "").toLowerCase();
  if (s.includes("resolv")) return "resolved";
  if (s.includes("close") || isCancelStatus(s)) return "closed";
  if (isProgressStatus(s)) return "in_progress";
  return "open";
}

/**
 * สถานะใดก็ได้ (task / project / issue / ค่าเก่า) → key — ใช้ในจุดที่ไม่รู้ชนิดแน่ชัด เช่น getStatusColor
 */
export function anyStatusKey(raw: string | null | undefined, overdue = false): StatusKey {
  const s = String(raw || "").toLowerCase().trim();
  if (overdue && !isExempt(s)) return "overdue";
  if (isDoneStatus(s)) return "done";
  if (isCancelStatus(s)) return s.includes("cancelled") || s.includes("canceled") ? "cancelled" : "cancel";
  if (isHoldStatus(s)) return "on_hold";
  if (isReviewStatus(s)) return "review";
  if (isProgressStatus(s)) return "in_progress";
  if (isPlanning(s)) return "planning";
  if (s.includes("resolv")) return "resolved";
  if (s.includes("close")) return "closed";
  if (s === "open") return "open";
  if (s.includes("over") || s.includes("late") || s.includes("delay")) return "overdue";
  return "todo";
}

export const statusToken = (key: StatusKey): StatusToken => STATUS_TOKENS[key];
export const statusLabel = (key: StatusKey): string => STATUS_TOKENS[key].label;

/** สีทึบของสถานะเป็น RGB (jsPDF setFillColor) */
export function statusRgb(key: StatusKey): { r: number; g: number; b: number } {
  const hex = STATUS_TOKENS[key].hex.replace("#", "");
  return {
    r: parseInt(hex.slice(0, 2), 16),
    g: parseInt(hex.slice(2, 4), 16),
    b: parseInt(hex.slice(4, 6), 16),
  };
}
