/**
 * หา "วง" ของงานแม่-ลูก (A → B → A) ในข้อมูลเดิม
 * งานใหม่กันวนลูปตั้งแต่ตอนบันทึกแล้ว (validateParentTask) — ฟังก์ชันนี้ใช้ตรวจข้อมูลเก่าในหน้า data-health
 * คืนรายการวง แต่ละวงเป็น id ของงานในวง (ไม่ซ้ำวง)
 */
export function findParentCycles(rows: { id: string; parent_task_id: string | null }[]): string[][] {
  const parentOf = new Map(rows.map((r) => [r.id, r.parent_task_id]));
  const done = new Set<string>();
  const cycles: string[][] = [];

  for (const start of parentOf.keys()) {
    if (done.has(start)) continue;
    const path: string[] = [];
    const onPath = new Map<string, number>();
    let cur: string | null | undefined = start;
    while (cur && parentOf.has(cur) && !done.has(cur)) {
      if (onPath.has(cur)) {
        cycles.push(path.slice(onPath.get(cur)!));
        break;
      }
      onPath.set(cur, path.length);
      path.push(cur);
      cur = parentOf.get(cur);
    }
    for (const id of path) done.add(id);
  }
  return cycles;
}
