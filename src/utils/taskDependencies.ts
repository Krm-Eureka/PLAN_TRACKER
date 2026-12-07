import { addDaysYMD, diffDaysYMD, toYMD } from "@/utils/date";
import { findCycleInEdges } from "@/utils/graph";
import { DEPENDENCY_CASCADE_MAX, type DependencyType } from "@/constants/taskDependencies";

/**
 * เฟส 6: กติกา dependency (pure — ใช้ทั้งหน้าเว็บและ server)
 * วันที่นับรวมวันแรกและวันสุดท้าย และเป็นวันปฏิทิน
 *  - FS: วันเริ่มเร็วสุดของงานที่ต้องรอ = วันครบกำหนดของงานก่อน + 1 + lag
 *  - SS: วันเริ่มเร็วสุด = วันเริ่มของงานก่อน + lag
 * งานที่ไม่มีวันเริ่ม/วันครบกำหนด ผูกได้ แต่ไม่นำไปคำนวณ (ไม่ขัดกัน และไม่ถูกเลื่อน)
 */
export type DepTask = {
  id: string;
  task_name: string;
  start_date: string | null;
  due_date: string | null;
  parent_task_id: string | null;
  /** Done / Cancel */
  finished: boolean;
};

export type DepEdge = {
  id: string;
  predecessor_id: string;
  successor_id: string;
  type: DependencyType;
  lag_days: number;
};

export type DependencyIssue = { code: "self" | "missing_task" | "duplicate" | "cycle" | "parent_child"; message: string };

/** วันเริ่มเร็วสุดที่ dependency นี้อนุญาต ("" = คำนวณไม่ได้ เพราะงานก่อนไม่มีวันที่) */
export function earliestStart(dep: Pick<DepEdge, "type" | "lag_days">, pred: Pick<DepTask, "start_date" | "due_date">): string {
  if (dep.type === "SS") return addDaysYMD(pred.start_date, dep.lag_days);
  return addDaysYMD(pred.due_date, 1 + dep.lag_days);
}

const hasDates = (t: Pick<DepTask, "start_date" | "due_date">) => !!toYMD(t.start_date) && !!toYMD(t.due_date);

/** งาน a เป็นบรรพบุรุษของงาน b หรือไม่ (ตาม parent_task_id) */
function isAncestor(byId: ReadonlyMap<string, DepTask>, a: string, b: string): boolean {
  const seen = new Set<string>();
  for (let cur = byId.get(b)?.parent_task_id; cur && !seen.has(cur); cur = byId.get(cur)?.parent_task_id) {
    if (cur === a) return true;
    seen.add(cur);
  }
  return false;
}

/** ตรวจก่อนสร้าง/แก้ dependency (excludeId = dependency ที่กำลังแก้) */
export function dependencyProblem(
  tasks: readonly DepTask[],
  deps: readonly DepEdge[],
  predecessorId: string,
  successorId: string,
  excludeId?: string
): DependencyIssue | null {
  if (predecessorId === successorId) return { code: "self", message: "A task cannot depend on itself" };
  const byId = new Map(tasks.map((t) => [t.id, t]));
  if (!byId.has(predecessorId) || !byId.has(successorId)) return { code: "missing_task", message: "Both tasks must be in this project" };
  const others = deps.filter((d) => d.id !== excludeId);
  if (others.some((d) => d.predecessor_id === predecessorId && d.successor_id === successorId)) {
    return { code: "duplicate", message: "This link already exists" };
  }
  if (isAncestor(byId, predecessorId, successorId) || isAncestor(byId, successorId, predecessorId)) {
    return { code: "parent_child", message: "A task cannot depend on its own parent or subtask" };
  }
  const edges = [...others.map((d) => [d.predecessor_id, d.successor_id] as const), [predecessorId, successorId] as const];
  if (findCycleInEdges(edges)) {
    return { code: "cycle", message: `"${byId.get(predecessorId)!.task_name}" already waits on "${byId.get(successorId)!.task_name}"` };
  }
  return null;
}

export type DependencyConflict = { dependency_id: string; successor_id: string; earliest_start: string; actual_start: string };

/** จุดที่วันเริ่มของงานที่ต้องรอเร็วกว่าที่อนุญาต (ข้ามงานที่ไม่มีวันที่ และงานที่ต้องรอซึ่งจบแล้ว) */
export function findConflicts(tasks: readonly DepTask[], deps: readonly DepEdge[]): DependencyConflict[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const out: DependencyConflict[] = [];
  for (const d of deps) {
    const pred = byId.get(d.predecessor_id);
    const succ = byId.get(d.successor_id);
    if (!pred || !succ || !hasDates(pred) || !hasDates(succ) || succ.finished) continue;
    const earliest = earliestStart(d, pred);
    const actual = toYMD(succ.start_date);
    if (earliest && actual < earliest) out.push({ dependency_id: d.id, successor_id: succ.id, earliest_start: earliest, actual_start: actual });
  }
  return out;
}

export type CascadeMove = { task_id: string; task_name: string; from_start: string; from_due: string; to_start: string; to_due: string };
export type CascadeResult = {
  moves: CascadeMove[];
  blocked_finished: { task_id: string; task_name: string }[];
  truncated: boolean;
};

/**
 * เลื่อนงานต่อเนื่องหลังงาน changedId ได้วันใหม่ (ดันไปข้างหน้าอย่างเดียว ไม่ดึงให้เร็วขึ้น)
 * - คงความยาวงานเดิม · งานที่ต้องรอหลายทางใช้ค่าที่ช้าที่สุด
 * - งานที่จบแล้วไม่เลื่อน (รายงานใน blocked_finished) · งานไม่มีวันที่ข้าม
 * - ไม่แตะ baseline · moves ไม่รวมงาน changedId เอง
 * - only: เลื่อนเฉพาะงานที่ผู้ใช้เลือก งานอื่นอยู่ที่เดิม
 */
export function cascadeDates(
  tasks: readonly DepTask[],
  deps: readonly DepEdge[],
  changedId: string,
  next: { start_date: string; due_date: string },
  max = DEPENDENCY_CASCADE_MAX,
  only?: ReadonlySet<string>
): CascadeResult {
  const dates = new Map(tasks.map((t) => [t.id, { start: toYMD(t.start_date), due: toYMD(t.due_date) }]));
  const byId = new Map(tasks.map((t) => [t.id, t]));
  dates.set(changedId, { start: toYMD(next.start_date), due: toYMD(next.due_date) });

  const outgoing = new Map<string, DepEdge[]>();
  const incoming = new Map<string, DepEdge[]>();
  for (const d of deps) {
    outgoing.set(d.predecessor_id, [...(outgoing.get(d.predecessor_id) ?? []), d]);
    incoming.set(d.successor_id, [...(incoming.get(d.successor_id) ?? []), d]);
  }

  // งานที่อยู่ปลายทางจาก changedId (เฉพาะส่วนที่ได้รับผล) เรียงตามลำดับทอพอโลยี
  const reach = new Set<string>();
  const stack = [changedId];
  while (stack.length) {
    const id = stack.pop()!;
    for (const d of outgoing.get(id) ?? []) {
      if (!reach.has(d.successor_id)) {
        reach.add(d.successor_id);
        stack.push(d.successor_id);
      }
    }
  }
  // Kahn: นับเฉพาะเส้นที่มาจากงานที่ได้รับผลหรือจากงานที่เปลี่ยน
  const affected = (id: string) => id === changedId || reach.has(id);
  const remaining = new Map<string, number>();
  for (const id of reach) remaining.set(id, (incoming.get(id) ?? []).filter((d) => affected(d.predecessor_id)).length);
  const order: string[] = [];
  const ready: string[] = [changedId];
  while (ready.length) {
    const id = ready.shift()!;
    if (id !== changedId) order.push(id);
    for (const d of outgoing.get(id) ?? []) {
      const left = (remaining.get(d.successor_id) ?? 0) - 1;
      remaining.set(d.successor_id, left);
      if (left === 0) ready.push(d.successor_id);
    }
  }

  const moves: CascadeMove[] = [];
  const blocked: CascadeResult["blocked_finished"] = [];
  let truncated = false;
  for (const id of order) {
    const t = byId.get(id);
    const cur = dates.get(id);
    if (!t || !cur || !cur.start || !cur.due) continue;
    let need = "";
    for (const d of incoming.get(id) ?? []) {
      const p = dates.get(d.predecessor_id);
      if (!p || !p.start || !p.due) continue;
      const e = earliestStart(d, { start_date: p.start, due_date: p.due });
      if (e && e > need) need = e;
    }
    if (!need || cur.start >= need) continue;
    if (t.finished) {
      blocked.push({ task_id: id, task_name: t.task_name });
      continue;
    }
    // ผู้ใช้เลือกเองว่าจะเลื่อนงานไหน: งานที่ไม่ได้เลือกอยู่ที่เดิม (งานถัดไปคำนวณจากวันเดิมของมัน)
    if (only && !only.has(id)) continue;
    if (moves.length >= max) {
      truncated = true;
      break;
    }
    const shift = diffDaysYMD(cur.start, need) ?? 0;
    const to = { start: need, due: addDaysYMD(cur.due, shift) };
    moves.push({ task_id: id, task_name: t.task_name, from_start: cur.start, from_due: cur.due, to_start: to.start, to_due: to.due });
    dates.set(id, to);
  }
  return { moves, blocked_finished: blocked, truncated };
}
