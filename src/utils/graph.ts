/**
 * เครื่องมือกราฟ (pure) — ใช้กับผังองค์กร (ต้นไม้แม่-ลูก) และ Task Dependencies ในอนาคต
 */

/** child → parent (null/undefined = ราก) */
export type ParentMap = ReadonlyMap<string, string | null | undefined>;

/** บรรพบุรุษจากแม่ขึ้นไปจนถึงราก (หยุดเมื่อเจอวงวนหรือเกิน maxDepth) */
export function ancestorsOf(parentOf: ParentMap, id: string, maxDepth = 1000): string[] {
  const out: string[] = [];
  const seen = new Set<string>([id]);
  let cur = parentOf.get(id);
  while (cur && !seen.has(cur) && out.length < maxDepth) {
    out.push(cur);
    seen.add(cur);
    cur = parentOf.get(cur);
  }
  return out;
}

/** ถ้าตั้ง newParent เป็นแม่ของ child จะเกิดวงวนหรือไม่ (รวมกรณีเป็นแม่ของตัวเอง) */
export function wouldCreateCycle(parentOf: ParentMap, child: string, newParent: string | null | undefined): boolean {
  if (!newParent) return false;
  if (newParent === child) return true;
  return ancestorsOf(parentOf, newParent).includes(child);
}

/** หาวงวนในต้นไม้: คืนเส้นทางของวงแรกที่เจอ (เช่น [A, B, C, A]) หรือ null */
export function findCycle(parentOf: ParentMap): string[] | null {
  const done = new Set<string>();
  for (const start of parentOf.keys()) {
    if (done.has(start)) continue;
    const path: string[] = [];
    const onPath = new Map<string, number>();
    let cur: string | null | undefined = start;
    while (cur && !done.has(cur)) {
      if (onPath.has(cur)) return [...path.slice(onPath.get(cur)), cur];
      onPath.set(cur, path.length);
      path.push(cur);
      cur = parentOf.get(cur);
    }
    path.forEach((p) => done.add(p));
  }
  return null;
}

/** parent → children (เรียงตามลำดับที่พบ) */
export function childrenMap(parentOf: ParentMap): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [child, parent] of parentOf) {
    if (!parent) continue;
    const list = out.get(parent);
    if (list) list.push(child);
    else out.set(parent, [child]);
  }
  return out;
}

/** ลูกหลานทั้งหมดของ root (ไม่รวม root) — ปลอดภัยแม้ข้อมูลมีวงวน */
export function descendantsOf(children: ReadonlyMap<string, readonly string[]>, root: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>([root]);
  const stack = [...(children.get(root) ?? [])];
  while (stack.length) {
    const id = stack.pop() as string;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    stack.push(...(children.get(id) ?? []));
  }
  return out;
}

/**
 * หาวงวนในกราฟทิศทางทั่วไป (เช่น งาน A → B → C → A) ด้วย DFS
 * edges = [from, to]; คืนเส้นทางของวงแรกที่เจอ หรือ null
 */
export function findCycleInEdges(edges: readonly (readonly [string, string])[]): string[] | null {
  const adj = new Map<string, string[]>();
  for (const [a, b] of edges) {
    const list = adj.get(a);
    if (list) list.push(b);
    else adj.set(a, [b]);
  }
  const state = new Map<string, 1 | 2>(); // 1 = กำลังเดิน, 2 = เสร็จ
  const path: string[] = [];
  const visit = (n: string): string[] | null => {
    state.set(n, 1);
    path.push(n);
    for (const m of adj.get(n) ?? []) {
      const s = state.get(m);
      if (s === 1) return [...path.slice(path.indexOf(m)), m];
      if (!s) {
        const found = visit(m);
        if (found) return found;
      }
    }
    path.pop();
    state.set(n, 2);
    return null;
  };
  for (const n of adj.keys()) {
    if (!state.has(n)) {
      const found = visit(n);
      if (found) return found;
    }
  }
  return null;
}
