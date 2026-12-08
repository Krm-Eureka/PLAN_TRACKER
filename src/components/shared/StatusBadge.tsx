import {
  Circle,
  CircleAlert,
  CircleCheck,
  CirclePause,
  CirclePlay,
  CircleSlash,
  CircleX,
  ClipboardList,
  Eye,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  STATUS_TOKENS,
  anyStatusKey,
  issueStatusKey,
  projectStatusKey,
  taskStatusKey,
  type StatusKey,
} from "@/constants/statusTokens";

/** ไอคอนประจำสถานะ (lucide — ไม่ใช้ emoji) */
export const STATUS_ICONS: Record<StatusKey, LucideIcon> = {
  todo: Circle,
  planning: ClipboardList,
  in_progress: CirclePlay,
  review: Eye,
  on_hold: CirclePause,
  done: CircleCheck,
  cancel: CircleX,
  cancelled: CircleX,
  overdue: TriangleAlert,
  open: CircleAlert,
  resolved: CircleCheck,
  closed: CircleSlash,
};

type StatusKind = "task" | "project" | "issue" | "any";

interface StatusBadgeProps {
  /** ค่าดิบจาก DB (แปลงเป็นค่ามาตรฐานให้) */
  status?: string | null;
  /** หรือส่ง key มาตรฐานตรง ๆ */
  statusKey?: StatusKey;
  kind?: StatusKind;
  overdue?: boolean;
  size?: "sm" | "md";
  /** ข้อความแทนชื่อสถานะ (เช่น "Closed (cancel my report)") */
  label?: string;
  showIcon?: boolean;
  className?: string;
}

export function resolveStatusKey(status: string | null | undefined, kind: StatusKind = "any", overdue = false): StatusKey {
  if (kind === "task") return taskStatusKey(status, overdue);
  if (kind === "project") return projectStatusKey(status, overdue);
  if (kind === "issue") return issueStatusKey(status);
  return anyStatusKey(status, overdue);
}

/** ไอคอนของสถานะ (ใช้ใน legend / การ์ด / dropdown) */
export function StatusIcon({ statusKey, className }: { statusKey: StatusKey; className?: string }) {
  const Icon = STATUS_ICONS[statusKey];
  return <Icon className={className} aria-hidden="true" />;
}

/** Badge สถานะรูปแบบเดียวทั้งระบบ: ชื่อมาตรฐาน + สี + ไอคอน */
export function StatusBadge({
  status,
  statusKey,
  kind = "any",
  overdue = false,
  size = "md",
  label,
  showIcon = true,
  className,
}: StatusBadgeProps) {
  const key = statusKey ?? resolveStatusKey(status, kind, overdue);
  const token = STATUS_TOKENS[key];
  const Icon = STATUS_ICONS[key];
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full font-medium leading-none",
        size === "sm" ? "px-1.5 py-0.5 text-[10px]" : "px-2 py-1 text-xs",
        token.badge,
        className
      )}
      data-status={key}
    >
      {showIcon && <Icon className={size === "sm" ? "h-2.5 w-2.5" : "h-3 w-3"} aria-hidden="true" />}
      {label ?? token.label}
    </span>
  );
}
