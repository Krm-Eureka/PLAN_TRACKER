import { v7 as uuidv7 } from "uuid";
import { prisma } from "@/lib/prisma";
import { audit } from "@/lib/logger";
import { canManageOrg, invalidateProjectAccessCache, type SessionContext } from "@/lib/permissions";
import { isActiveAccount } from "@/lib/roles";
import { isCancelStatus, isDoneStatus } from "@/constants/status";
import { DEFAULT_ORG_RANK, isOrgNodeType, isOrgRank, type OrgNodeType, type OrgRank } from "@/constants/org";
import { rankCounts } from "@/utils/orgPeople";
import {
  checkOrgOps,
  diffOrgStates,
  divisionNameOf,
  isTempId,
  staleOrgOps,
  type OrgChange,
  type OrgIssue,
  type OrgOp,
  type OrgState,
} from "@/utils/orgChanges";

/**
 * ผังองค์กร: อ่านผัง และบันทึกชุดการเปลี่ยนแปลงใน transaction เดียว
 * หัวหน้าโหนด (head_user_id) ใช้แสดงผลอย่างเดียว — สิทธิ์ยังมาจาก role เหมือนเดิม
 */

type Db = Pick<typeof prisma, "department" | "user" | "projectDepartment">;

const rankOf = (v: string | null | undefined): OrgRank => (isOrgRank(v) ? v : DEFAULT_ORG_RANK);

const personName = (u: { name_en: string; name_th: string; nickname?: string | null; id: string }) =>
  u.name_en || u.name_th || u.nickname || u.id;

/** สถานะผังปัจจุบันจาก DB (รูปแบบเดียวกับที่ใช้ตรวจใน src/utils/orgChanges.ts) */
export async function loadOrgState(db: Db = prisma) {
  const [nodes, users, links] = await Promise.all([
    db.department.findMany({ orderBy: [{ sort_order: "asc" }, { name: "asc" }] }),
    db.user.findMany({
      select: {
        id: true,
        name_en: true,
        name_th: true,
        nickname: true,
        position: true,
        department_id: true,
        role_system: true,
        color: true,
        org_rank: true,
        supervisor_id: true,
        updated_at: true,
      },
      orderBy: { name_en: "asc" },
    }),
    db.projectDepartment.findMany({ select: { department_id: true, project: { select: { status: true } } } }),
  ]);
  const projectLinks: Record<string, number> = {};
  const activeProjects: Record<string, number> = {};
  for (const l of links) {
    projectLinks[l.department_id] = (projectLinks[l.department_id] ?? 0) + 1;
    if (!isDoneStatus(l.project.status) && !isCancelStatus(l.project.status)) {
      activeProjects[l.department_id] = (activeProjects[l.department_id] ?? 0) + 1;
    }
  }
  const state: OrgState = {
    nodes: nodes.map((n) => ({
      department_id: n.department_id,
      name: n.name,
      parent_department_id: n.parent_department_id,
      node_type: (isOrgNodeType(n.node_type) ? n.node_type : "DEPARTMENT") as OrgNodeType,
      head_user_id: n.head_user_id,
      sort_order: n.sort_order,
      color: n.color,
      is_active: n.is_active,
      layout_x: n.layout_x,
      layout_y: n.layout_y,
      updated_at: n.updated_at.toISOString(),
    })),
    people: users.map((u) => ({
      id: u.id,
      name: personName(u),
      department_id: u.department_id,
      active: isActiveAccount(u.id, u.role_system),
      org_rank: rankOf(u.org_rank),
      supervisor_id: u.supervisor_id,
      updated_at: u.updated_at.toISOString(),
    })),
    projectLinks,
  };
  return { state, users, nodes, activeProjects };
}

export type OrgViewNode = Omit<OrgState["nodes"][number], "layout_x" | "layout_y"> & {
  layout_x: number | null;
  layout_y: number | null;
  division_name: string | null;
  stats: { people: number; active_projects: number; ranks: Record<OrgRank, number> };
};

export type OrgViewPerson = {
  id: string;
  name_en: string;
  name_th: string;
  nickname: string | null;
  position: string | null;
  department_id: string | null;
  color: string | null;
  active: boolean;
  org_rank: OrgRank;
  supervisor_id: string | null;
  updated_at: string;
};

export type OrgView = { nodes: OrgViewNode[]; people: OrgViewPerson[]; projectLinks: Record<string, number>; can_edit: boolean };

/** ผังสำหรับหน้าเว็บ — ทุกคนที่ใช้งานได้เห็นทั้งผัง; บัญชีรออนุมัติแสดงเฉพาะผู้ที่แก้ผังได้ */
export async function getOrgView(ctx: SessionContext): Promise<OrgView> {
  const [{ state, users, activeProjects }, canEdit] = await Promise.all([loadOrgState(), canManageOrg(ctx)]);
  const people = users
    .map((u) => ({
      id: u.id,
      name_en: u.name_en,
      name_th: u.name_th,
      nickname: u.nickname,
      position: u.position,
      department_id: u.department_id,
      color: u.color,
      active: isActiveAccount(u.id, u.role_system),
      org_rank: rankOf(u.org_rank),
      // หัวหน้าที่ผู้ดูไม่เห็น (บัญชีรออนุมัติ) → ไม่ส่ง id ไป
      supervisor_id: u.supervisor_id,
      updated_at: u.updated_at.toISOString(),
    }))
    .filter((p) => canEdit || p.active);
  const visible = new Set(people.map((p) => p.id));
  for (const p of people) if (p.supervisor_id && !visible.has(p.supervisor_id)) p.supervisor_id = null;
  const peopleIn = new Map<string, number>();
  const byDept = new Map<string, typeof people>();
  for (const p of people) {
    if (!p.department_id) continue;
    if (p.active) peopleIn.set(p.department_id, (peopleIn.get(p.department_id) ?? 0) + 1);
    byDept.set(p.department_id, [...(byDept.get(p.department_id) ?? []), p]);
  }

  return {
    nodes: state.nodes.map((n) => ({
      ...n,
      layout_x: n.layout_x ?? null,
      layout_y: n.layout_y ?? null,
      division_name: divisionNameOf(state.nodes, n.department_id),
      stats: {
        people: peopleIn.get(n.department_id) ?? 0,
        active_projects: activeProjects[n.department_id] ?? 0,
        ranks: rankCounts(byDept.get(n.department_id) ?? []),
      },
    })),
    people,
    projectLinks: state.projectLinks,
    can_edit: canEdit,
  };
}

export type ApplyOrgResult =
  | { ok: true; changes: OrgChange[]; created: Record<string, string> }
  | { ok: false; reason: "forbidden" }
  | { ok: false; reason: "stale"; ids: string[] }
  | { ok: false; reason: "invalid"; issues: OrgIssue[] }
  | { ok: false; reason: "no_changes" };

/** ข้อมูลการเปลี่ยนแปลงสำหรับ Audit Trail (รูปแบบ v2) */
export function orgAuditDetails(changes: OrgChange[], opsCount: number): Record<string, unknown> {
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  const changed: string[] = [];
  for (const c of changes) {
    const key = `${c.subject} · ${c.field}`;
    before[key] = c.before;
    after[key] = c.after;
    changed.push(key);
  }
  return {
    v: 2,
    before,
    after,
    changed_fields: changed,
    meta: {
      ops: opsCount,
      created_units: changes.filter((c) => c.kind === "node_created").length,
      moved_people: changes.filter((c) => c.kind === "person_moved").length,
      rank_changes: changes.filter((c) => c.kind === "rank_changed").length,
      supervisor_changes: changes.filter((c) => c.kind === "supervisor_changed").length,
      supervisors_cleared: changes.filter((c) => c.kind === "supervisor_cleared").length,
      layout_changed: changes.some((c) => c.kind === "layout_changed"),
    },
  };
}

/**
 * บันทึกชุดการเปลี่ยนแปลง (Edit Mode → ยืนยัน) ใน transaction เดียว
 *  - ล็อกการแก้ผังทั้งระบบ (advisory lock) กันสองคนบันทึกพร้อมกัน
 *  - op ที่แก้แถวซึ่งมีคนแก้ไปแล้ว → stale (หน้าเว็บให้โหลดผังใหม่)
 *  - ตรวจกติกาทั้งผังซ้ำฝั่ง server (วงวน, ระดับชั้น, การปิดหน่วย, ชื่อซ้ำ ...)
 */
export async function applyOrgChanges(ctx: SessionContext, input: { ops: OrgOp[]; reason?: string | null }): Promise<ApplyOrgResult> {
  if (!(await canManageOrg(ctx))) return { ok: false, reason: "forbidden" };

  const result = await prisma.$transaction(
    async (tx) => {
      // $executeRaw: pg_advisory_xact_lock คืนค่า void ซึ่ง $queryRaw อ่านไม่ได้ (Prisma 7 + adapter-pg)
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('org_structure'))`;
      const { state: current } = await loadOrgState(tx);

      const stale = staleOrgOps(current, input.ops);
      if (stale.length) return { ok: false as const, reason: "stale" as const, ids: stale };

      const { state: next, issues } = checkOrgOps(current, input.ops);
      if (issues.length) return { ok: false as const, reason: "invalid" as const, issues };

      const changes = diffOrgStates(current, next);
      if (!changes.length) return { ok: false as const, reason: "no_changes" as const };

      // โหนดใหม่: สร้างแบบยังไม่มีแม่ก่อน แล้วค่อยตั้งแม่ทั้งหมด (โหนดใหม่อาจอยู่ใต้โหนดใหม่อีกตัว)
      const realId = new Map<string, string>();
      for (const n of next.nodes) if (isTempId(n.department_id)) realId.set(n.department_id, uuidv7());
      const idOf = (id: string | null) => (id ? realId.get(id) ?? id : null);

      for (const n of next.nodes) {
        if (!isTempId(n.department_id)) continue;
        await tx.department.create({
          data: {
            id: uuidv7(),
            department_id: idOf(n.department_id) as string,
            name: n.name,
            node_type: n.node_type,
            head_user_id: n.head_user_id,
            color: n.color,
            sort_order: n.sort_order,
            is_active: n.is_active,
            layout_x: n.layout_x ?? null,
            layout_y: n.layout_y ?? null,
          },
        });
      }

      const before = new Map(current.nodes.map((n) => [n.department_id, n]));
      const moved = next.nodes.filter((n) => (before.get(n.department_id)?.parent_department_id ?? null) !== n.parent_department_id);
      // ปลดแม่ของโหนดที่ย้ายก่อน แล้วค่อยตั้งแม่ใหม่ — ไม่มีวงวนชั่วคราวระหว่างทาง (trigger ใน DB ตรวจทุกแถว)
      for (const n of moved) {
        if (before.has(n.department_id) && before.get(n.department_id)?.parent_department_id) {
          await tx.department.update({ where: { department_id: n.department_id }, data: { parent_department_id: null } });
        }
      }
      for (const n of next.nodes) {
        const o = before.get(n.department_id);
        const parentChanged = (o?.parent_department_id ?? null) !== n.parent_department_id;
        const fieldsChanged =
          !!o &&
          (o.name !== n.name ||
            o.node_type !== n.node_type ||
            o.head_user_id !== n.head_user_id ||
            o.color !== n.color ||
            o.sort_order !== n.sort_order ||
            o.is_active !== n.is_active ||
            (o.layout_x ?? null) !== (n.layout_x ?? null) ||
            (o.layout_y ?? null) !== (n.layout_y ?? null));
        if (!parentChanged && !fieldsChanged) continue;
        await tx.department.update({
          where: { department_id: idOf(n.department_id) as string },
          data: {
            ...(parentChanged ? { parent_department_id: idOf(n.parent_department_id) } : {}),
            ...(fieldsChanged
              ? {
                  name: n.name,
                  node_type: n.node_type,
                  head_user_id: n.head_user_id,
                  color: n.color,
                  sort_order: n.sort_order,
                  is_active: n.is_active,
                  layout_x: n.layout_x ?? null,
                  layout_y: n.layout_y ?? null,
                }
              : {}),
          },
        });
      }

      // คน: ปลดหัวหน้าที่เปลี่ยนก่อน แล้วค่อยตั้งหัวหน้าใหม่ — ไม่มีวงวนชั่วคราวระหว่างทาง (trigger ใน DB ตรวจทุกแถว)
      const oldPerson = new Map(current.people.map((p) => [p.id, p]));
      const supChanged = next.people.filter((p) => (oldPerson.get(p.id)?.supervisor_id ?? null) !== p.supervisor_id);
      for (const p of supChanged) {
        if (oldPerson.get(p.id)?.supervisor_id) await tx.user.update({ where: { id: p.id }, data: { supervisor_id: null } });
      }
      for (const p of next.people) {
        const o = oldPerson.get(p.id);
        if (!o) continue;
        const data: { department_id?: string | null; org_rank?: OrgRank; supervisor_id?: string | null } = {};
        if (o.department_id !== p.department_id) data.department_id = idOf(p.department_id);
        if (o.org_rank !== p.org_rank) data.org_rank = p.org_rank;
        if (o.supervisor_id !== p.supervisor_id && p.supervisor_id) data.supervisor_id = p.supervisor_id;
        if (Object.keys(data).length) await tx.user.update({ where: { id: p.id }, data });
      }

      return { ok: true as const, changes, created: Object.fromEntries(realId) };
    },
    { timeout: 20_000 }
  );

  if (result.ok) {
    invalidateProjectAccessCache();
    await audit(ctx, {
      action: "UPDATE ORG STRUCTURE",
      entity_type: "department",
      label: `Org chart (${result.changes.length} change${result.changes.length === 1 ? "" : "s"})`,
      details: orgAuditDetails(result.changes, input.ops.length),
      reason: input.reason?.trim() || null,
    });
  }
  return result;
}

/** ข้อมูลใน Drawer ของผังบุคลากร — ไม่ส่งเบอร์โทร/ข้อมูลสิทธิ์ (กติกาเดียวกับ src/lib/publicUser.ts) */
export type OrgPersonCard = {
  id: string;
  name: string;
  position: string | null;
  email: string;
  department_id: string | null;
  department_name: string | null;
  org_rank: OrgRank;
  supervisor: { id: string; name: string } | null;
  direct_reports: number;
  active_tasks: number;
};

export async function getOrgPersonCard(ctx: SessionContext, userId: string): Promise<OrgPersonCard | "forbidden" | "not_found"> {
  if (!isActiveAccount(ctx.id, ctx.role_system)) return "forbidden";
  const u = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name_en: true,
      name_th: true,
      nickname: true,
      position: true,
      email: true,
      role_system: true,
      department_id: true,
      department: { select: { name: true } },
      org_rank: true,
      supervisor: { select: { id: true, name_en: true, name_th: true, nickname: true, role_system: true } },
      _count: { select: { subordinates: true } },
    },
  });
  if (!u) return "not_found";
  // บัญชีรออนุมัติ: เห็นเฉพาะผู้ที่แก้ผังได้ (เหมือน getOrgView)
  if (!isActiveAccount(u.id, u.role_system) && !(await canManageOrg(ctx))) return "not_found";
  const assigned = await prisma.taskAssignee.findMany({ where: { user_id: u.id }, select: { task: { select: { status: true } } } });
  const sup = u.supervisor && isActiveAccount(u.supervisor.id, u.supervisor.role_system) ? u.supervisor : null;
  return {
    id: u.id,
    name: personName(u),
    position: u.position,
    email: u.email,
    department_id: u.department_id,
    department_name: u.department?.name ?? null,
    org_rank: rankOf(u.org_rank),
    supervisor: sup ? { id: sup.id, name: personName(sup) } : null,
    direct_reports: u._count.subordinates,
    active_tasks: assigned.filter((a) => !isDoneStatus(a.task.status) && !isCancelStatus(a.task.status)).length,
  };
}
