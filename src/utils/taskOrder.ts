/**
 * ลำดับของงานใหม่ (task_order) = ลำดับสูงสุดของพี่น้อง + 1
 * เดิมใช้ "จำนวนพี่น้อง + 1" → ลบงานกลางแล้วสร้างใหม่ได้เลขซ้ำกับงานเดิม (Gantt เรียงผิด)
 *
 * รูปแบบ: งานหลัก "3", งานย่อยของ "3" → "3.1", "3.2", …
 */
export function nextTaskOrder(
  tasks: { id: string; parent_task_id: string | null; task_order: string | null }[],
  parentId: string | null | undefined
): string {
  const parent = parentId ? tasks.find((t) => t.id === parentId) : undefined;
  const prefix = parent?.task_order ? `${parent.task_order}.` : "";
  const siblings = tasks.filter((t) => (parentId ? t.parent_task_id === parentId : !t.parent_task_id));

  let max = 0;
  for (const s of siblings) {
    const order = String(s.task_order || "").trim();
    const last = order.startsWith(prefix) ? order.slice(prefix.length) : order.split(".").pop() || "";
    const n = parseInt(last.split(".")[0], 10);
    if (Number.isFinite(n) && n > max) max = n;
  }
  // พี่น้องที่ไม่มีเลขลำดับ ยังนับเป็นจำนวนขั้นต่ำ (กันเลขซ้ำกับลำดับที่แสดงบนจอ)
  const next = Math.max(max, siblings.length) + 1;
  return `${prefix}${next}`;
}
