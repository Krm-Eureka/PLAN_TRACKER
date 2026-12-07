import type { Task } from "gantt-task-react";
import type { DependencyConflictDto, TaskDependencyDto } from "@/constants/taskDependencies";

/**
 * เฟส 6: ลูกศร dependency บน Gantt (gantt-task-react วาดจาก `dependencies` = id งานก่อน)
 * ไลบรารีวาดแบบเดียว (ท้ายงานก่อน → หัวงานนี้) — SS แสดงเป็นป้ายใน tooltip
 * งานที่ขัดกัน: พื้นแท่งสีชมพู + ข้อมูลใน tooltip
 */
export type DependencyInfo = {
  waitsOn: { name: string; type: TaskDependencyDto["type"]; lag_days: number }[];
  conflict: { earliest_start: string } | null;
};

const CONFLICT_BG = "#fecdd3";
const CONFLICT_BG_SELECTED = "#fda4af";

export function withDependencyLinks(items: Task[], deps: readonly TaskDependencyDto[], conflicts: readonly DependencyConflictDto[], showArrows: boolean): Task[] {
  if (!deps.length) return items;
  const visible = new Set(items.map((t) => t.id));
  const nameOf = new Map(items.map((t) => [t.id, t.name]));
  const conflictOf = new Map(conflicts.map((c) => [c.successor_id, c]));
  return items.map((t) => {
    const incoming = deps.filter((d) => d.successor_id === t.id);
    if (!incoming.length) return t;
    const c = conflictOf.get(t.id);
    const info: DependencyInfo = {
      waitsOn: incoming.map((d) => ({ name: nameOf.get(d.predecessor_id) ?? "(task on another page)", type: d.type, lag_days: d.lag_days })),
      conflict: c ? { earliest_start: c.earliest_start } : null,
    };
    return {
      ...t,
      ...info,
      dependencies: showArrows ? incoming.map((d) => d.predecessor_id).filter((id) => visible.has(id)) : undefined,
      styles: c ? { ...t.styles, backgroundColor: CONFLICT_BG, backgroundSelectedColor: CONFLICT_BG_SELECTED } : t.styles,
    } as Task;
  });
}
