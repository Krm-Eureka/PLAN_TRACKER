import { Link2, AlertTriangle } from "lucide-react";

/** ป้ายเล็กใต้ชื่องานในหน้า Tasks: ต้องรองานอื่น / วันเริ่มขัดกับ dependency (ข้อมูลคำนวณฝั่ง server) */
export function DependencyBadges({ waitingOn, dateConflict }: { waitingOn?: number; dateConflict?: boolean }) {
  if (!waitingOn && !dateConflict) return null;
  return (
    <span className="flex flex-wrap items-center gap-1 mt-0.5" data-testid="dependency-badges">
      {!!waitingOn && (
        <span className="inline-flex items-center gap-0.5 rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-sky-700" title={`Waits on ${waitingOn} task(s)`}>
          <Link2 className="h-3 w-3" aria-hidden /> Waiting on {waitingOn}
        </span>
      )}
      {dateConflict && (
        <span className="inline-flex items-center gap-0.5 rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-700" title="Starts before its dependency allows">
          <AlertTriangle className="h-3 w-3" aria-hidden /> Date conflict
        </span>
      )}
    </span>
  );
}
