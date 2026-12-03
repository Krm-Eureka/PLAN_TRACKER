/**
 * กติกาการเห็น/อ้างอิง Weekly Plan (ใช้ร่วมกันทั้ง GET /api/plans, join และการบันทึกแผน)
 *
 * เห็นแผนได้เมื่อ:
 *  - viewScope = GLOBAL
 *  - เป็นเจ้าของ หรือมีชื่อใน companions (อ่านจาก companions เท่านั้น — ตาราง PlanMember มาจาก backfill และไม่ถูกอัปเดต)
 *  - viewScope = DEPT และเจ้าของแผนอยู่แผนกเดียวกัน
 *  - แผนผูกโปรเจกต์ที่เห็นรายละเอียดได้
 */
import { prisma } from "@/lib/prisma";
import { getProjectAccess, getRolePermissions, myDepartmentScope, assigneeIdsOf, type SessionContext } from "@/lib/permissions";
import { isActiveAccount } from "@/lib/roles";

type PlanLike = { user_id: string | null; companions: string | null; project_id: string | null };
type UserLike = { id: string; department_id: string | null };

export async function planVisibility(
  ctx: SessionContext,
  users?: UserLike[]
): Promise<(p: PlanLike) => boolean> {
  if (!isActiveAccount(ctx.id, ctx.role_system)) return () => false;
  const perms = await getRolePermissions(ctx);
  if (perms.viewScope === "GLOBAL") return () => true;

  const people =
    users ?? (await prisma.user.findMany({ select: { id: true, department_id: true } }));
  // คนในแผนกของฉัน + หน่วยย่อยใต้แผนก
  const deptScope = perms.viewScope === "DEPT" ? await myDepartmentScope(ctx) : new Set<string>();
  const sameDept = new Set(
    people.filter((u) => deptScope.has((u.department_id || "").toLowerCase())).map((u) => u.id)
  );
  const access = await getProjectAccess(ctx);
  const myId = ctx.id.toLowerCase();

  return (p) =>
    p.user_id === ctx.id ||
    assigneeIdsOf(p.companions).includes(myId) ||
    (perms.viewScope === "DEPT" && sameDept.has(p.user_id || "")) ||
    (p.project_id ? access.all || access.ids.has(p.project_id) : false);
}

/**
 * ตรวจค่าอ้างอิงของแผนก่อนบันทึก (กัน FK ล้มหลังบันทึกไปแล้ว → 500 → ผู้ใช้กดซ้ำ → แผนซ้ำ)
 *  - companions: เหลือเฉพาะ user ที่มีอยู่จริงและไม่ใช่เจ้าของ (คงลำดับเดิม ไม่ซ้ำ)
 *  - project_id / task_id: ต้องมีอยู่จริง (ค่าว่าง/null = ไม่ผูก)
 */
export async function cleanPlanRefs(input: {
  ownerId: string;
  companions?: string;
  project_id?: string | null;
  task_id?: string | null;
}): Promise<{ ok: true; companions?: string } | { ok: false; message: string }> {
  if (input.project_id) {
    const p = await prisma.project.findUnique({ where: { id: input.project_id }, select: { id: true } });
    if (!p) return { ok: false, message: "Project not found" };
  }
  if (input.task_id) {
    const t = await prisma.task.findUnique({ where: { id: input.task_id }, select: { id: true } });
    if (!t) return { ok: false, message: "Task not found" };
  }
  if (input.companions === undefined) return { ok: true };

  const wanted = [
    ...new Set(
      String(input.companions)
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s && s !== input.ownerId)
    ),
  ];
  if (!wanted.length) return { ok: true, companions: "" };
  const found = await prisma.user.findMany({ where: { id: { in: wanted } }, select: { id: true } });
  const known = new Set(found.map((u) => u.id));
  return { ok: true, companions: wanted.filter((id) => known.has(id)).join(", ") };
}
