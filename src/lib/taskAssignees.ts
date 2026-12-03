import { prisma } from "@/lib/prisma";

/**
 * แปลงค่าผู้รับผิดชอบที่ส่งมา (array หรือข้อความคั่นจุลภาค — zIdCsv ส่ง "a,b") เป็นรายการ id
 * ไม่ซ้ำ คงลำดับเดิม
 */
export function parseAssigneeInput(raw: unknown): string[] {
  const parts = Array.isArray(raw) ? raw.flatMap((v) => String(v ?? "").split(",")) : String(raw ?? "").split(",");
  return [...new Set(parts.map((s) => s.trim()).filter(Boolean))];
}

/**
 * ผู้รับผิดชอบที่มีอยู่จริงในระบบ + ข้อความที่เก็บในฟิลด์เดิม
 * (id ที่ไม่มีในระบบถูกตัดทิ้ง กันชื่อเป็น id ดิบ และกันแจ้งเตือนล้มเพราะ FK)
 */
export async function resolveAssignees(raw: unknown): Promise<{
  ids: string[];
  idString: string;
  nameString: string;
  emailString: string;
}> {
  const wanted = parseAssigneeInput(raw);
  if (!wanted.length) return { ids: [], idString: "", nameString: "", emailString: "" };
  const users = await prisma.user.findMany({
    where: { id: { in: wanted } },
    select: { id: true, name_en: true, name_th: true, email: true },
  });
  const byId = new Map(users.map((u) => [u.id, u]));
  const found = wanted.map((id) => byId.get(id)).filter((u): u is NonNullable<typeof u> => Boolean(u));
  return {
    ids: found.map((u) => u.id),
    idString: found.map((u) => u.id).join(", "),
    nameString: found.map((u) => u.name_en || u.name_th || u.email).join(", "),
    emailString: found.map((u) => u.email).join(", "),
  };
}

/**
 * ตรวจงานแม่: ต้องเป็น task ในโปรเจกต์เดียวกัน, ไม่ใช่ตัวเอง และไม่ใช่งานลูกหลานของตัวเอง (กันวนลูป)
 * คืนข้อความ error หรือ null ถ้าใช้ได้
 */
export async function validateParentTask(params: {
  taskId: string | null;
  projectKeys: string[];
  parentId: string | null | undefined;
}): Promise<string | null> {
  const parentId = params.parentId || null;
  if (!parentId) return null;
  if (params.taskId && parentId === params.taskId) return "A task cannot be its own parent";
  const parent = await prisma.task.findUnique({ where: { id: parentId }, select: { id: true, project_id: true, parent_task_id: true } });
  if (!parent || !params.projectKeys.includes(parent.project_id)) return "Parent task must be in the same project";
  if (params.taskId) {
    // เดินขึ้นจากงานแม่ใหม่ ถ้าเจอตัวเอง = จะวนลูป
    let cursor: string | null = parent.parent_task_id;
    const seen = new Set<string>([parent.id]);
    while (cursor && !seen.has(cursor)) {
      if (cursor === params.taskId) return "A task cannot be moved under its own sub-task";
      seen.add(cursor);
      const next: { parent_task_id: string | null } | null = await prisma.task.findUnique({
        where: { id: cursor },
        select: { parent_task_id: true },
      });
      cursor = next?.parent_task_id ?? null;
    }
  }
  return null;
}

/**
 * เงื่อนไขหา "งานของผู้ใช้คนนี้" ผ่านตาราง TaskAssignee (มี index ที่ user_id)
 * แทน assignee_id LIKE '%id%' ที่ต้องสแกนทั้งตารางและจับคู่ผิดได้ถ้า id หนึ่งเป็นส่วนของอีก id
 * ตารางนี้ซิงก์กับ assignee_id ทุกครั้งที่บันทึกงาน (src/lib/assignmentSync.ts)
 */
export function assignedToUserWhere(userId: string) {
  return { assignees: { some: { user_id: userId } } } as const;
}
