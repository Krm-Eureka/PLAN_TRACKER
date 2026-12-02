/**
 * เขียนผู้รับผิดชอบงาน / ผู้ร่วมแผน ที่เดียว
 *
 *  - ล็อกแถว (SELECT … FOR UPDATE) ใน transaction เดียวกับการอ่าน-แก้-เขียน
 *    → สองคน join แผน/แก้งานพร้อมกันไม่ทับค่ากันจนชื่อหาย
 *  - sync ตาราง TaskAssignee / PlanMember ให้ตรงกับฟิลด์เดิม (assignee_id / companions) เสมอ
 *    (ฟิลด์เดิมยังเป็นแหล่งข้อมูลหลักที่ใช้ตรวจสิทธิ์)
 *  - การเปลี่ยนแผน "เพิ่ม" ผู้รับผิดชอบงานได้อย่างเดียว ไม่ถอดออก
 *    (ถอดจากงานต้องทำที่งานโดย PM — กันถอดคนที่ PM มอบงานให้เองโดยไม่ตั้งใจ)
 */
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";

type Tx = Prisma.TransactionClient;

export const splitIds = (raw: unknown): string[] => [
  ...new Set(
    String(raw ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  ),
];

/** id หรืออีเมล (ข้อมูลเก่า) → user id ที่มีอยู่จริง */
async function resolveUserIds(tx: Tx, tokens: string[]): Promise<string[]> {
  if (!tokens.length) return [];
  const lower = tokens.map((t) => t.toLowerCase());
  const users = await tx.user.findMany({
    where: { OR: [{ id: { in: tokens } }, { email: { in: lower, mode: "insensitive" } }] },
    select: { id: true, email: true },
  });
  const out: string[] = [];
  for (const t of tokens) {
    const u = users.find((x) => x.id === t || (x.email || "").toLowerCase() === t.toLowerCase());
    if (u && !out.includes(u.id)) out.push(u.id);
  }
  return out;
}

/** ทำให้แถว TaskAssignee ของงานตรงกับ assignee_id */
export async function syncTaskAssigneeRows(tx: Tx, taskId: string, assigneeIdField: string | null | undefined) {
  const ids = await resolveUserIds(tx, splitIds(assigneeIdField));
  await tx.taskAssignee.deleteMany({ where: { task_id: taskId, ...(ids.length ? { user_id: { notIn: ids } } : {}) } });
  if (ids.length) {
    await tx.taskAssignee.createMany({ data: ids.map((user_id) => ({ task_id: taskId, user_id })), skipDuplicates: true });
  }
}

/** ทำให้แถว PlanMember ของแผนตรงกับ เจ้าของ + companions */
export async function syncPlanMemberRows(tx: Tx, planId: string, ownerId: string | null | undefined, companions: string | null | undefined) {
  const ids = await resolveUserIds(tx, [...(ownerId ? [ownerId] : []), ...splitIds(companions)]);
  await tx.planMember.deleteMany({ where: { plan_id: planId, ...(ids.length ? { user_id: { notIn: ids } } : {}) } });
  if (ids.length) {
    await tx.planMember.createMany({ data: ids.map((user_id) => ({ plan_id: planId, user_id })), skipDuplicates: true });
  }
}

async function lockRow(tx: Tx, table: "Task" | "Plan", id: string) {
  if (table === "Task") await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${id} FOR UPDATE`;
  else await tx.$queryRaw`SELECT id FROM "Plan" WHERE id = ${id} FOR UPDATE`;
}

/**
 * เพิ่มผู้รับผิดชอบให้งาน (ไม่ถอดใครออก) — คืน id ที่เพิ่มเข้าไปจริง
 * ใช้เมื่อมีคนเข้าร่วมแผนที่ผูกกับงาน
 */
export async function addTaskAssignees(taskId: string, userIds: string[]): Promise<string[]> {
  if (!taskId || !userIds.length) return [];
  return prisma.$transaction(async (tx) => {
    await lockRow(tx, "Task", taskId);
    const task = await tx.task.findUnique({ where: { id: taskId }, select: { assignee_id: true } });
    if (!task) return [];
    const current = splitIds(task.assignee_id);
    const has = new Set(current.map((x) => x.toLowerCase()));
    const wanted = (await resolveUserIds(tx, userIds)).filter((id) => !has.has(id.toLowerCase()));
    if (!wanted.length) return [];

    const next = [...current, ...wanted];
    const users = await tx.user.findMany({ where: { id: { in: next } }, select: { id: true, name_en: true, name_th: true, email: true } });
    const name = (id: string) => {
      const u = users.find((x) => x.id === id);
      return u ? u.name_en || u.name_th || u.email : id;
    };
    const assignee_id = next.join(", ");
    await tx.task.update({ where: { id: taskId }, data: { assignee_id, assignee_name: next.map(name).join(", ") } });
    await syncTaskAssigneeRows(tx, taskId, assignee_id);
    return wanted;
  });
}

/**
 * แก้รายชื่อผู้ร่วมแผนแบบล็อกแถว: mutate รับรายชื่อปัจจุบัน คืนรายชื่อใหม่
 * คืน { before, after } หรือ null ถ้าไม่พบแผน
 */
export async function updatePlanCompanions(
  planId: string,
  mutate: (current: string[]) => string[]
): Promise<{ before: string[]; after: string[] } | null> {
  return prisma.$transaction(async (tx) => {
    await lockRow(tx, "Plan", planId);
    const plan = await tx.plan.findUnique({ where: { id: planId }, select: { user_id: true, companions: true } });
    if (!plan) return null;
    const before = splitIds(plan.companions);
    const after = [...new Set(mutate([...before]).map((s) => s.trim()).filter(Boolean))];
    const companions = after.join(", ");
    if (companions !== before.join(", ")) {
      await tx.plan.update({ where: { id: planId }, data: { companions } });
    }
    await syncPlanMemberRows(tx, planId, plan.user_id, companions);
    return { before, after };
  });
}
