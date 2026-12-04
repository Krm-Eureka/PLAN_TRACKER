import {
  ASSIGNABLE_NODE_TYPES,
  ORG_NAME_MAX,
  ORG_NODE_LABEL,
  ORG_NODE_RANK,
  ORG_RANK_LABEL,
  isOrgNodeType,
  type OrgNodeType,
  type OrgRank,
} from "@/constants/org";
import { ancestorsOf, childrenMap, findCycle } from "@/utils/graph";
import { departmentScopeOf, detachOutOfScope, validatePeople } from "@/utils/orgPeople";

/**
 * ผังองค์กร: ใช้การเปลี่ยนแปลง (draft ops) กับสถานะ แล้วตรวจกติกา — pure ใช้ทั้งหน้าเว็บ (ตรวจทันที) และ server (ตรวจซ้ำก่อนบันทึก)
 */

export type OrgNode = {
  department_id: string;
  name: string;
  parent_department_id: string | null;
  node_type: OrgNodeType;
  head_user_id: string | null;
  sort_order: number;
  color: string | null;
  is_active: boolean;
  /** ตำแหน่งบนผัง canvas (null = จัดอัตโนมัติ) */
  layout_x?: number | null;
  layout_y?: number | null;
  /** เวลาแก้ล่าสุดจาก DB (null = โหนดใหม่ใน draft) */
  updated_at: string | null;
};

export type OrgPerson = {
  id: string;
  name: string;
  department_id: string | null;
  /** บัญชีใช้งานได้ (ไม่ใช่ pending) */
  active: boolean;
  /** ผังบุคลากร (แสดงผลเท่านั้น ไม่เกี่ยวกับสิทธิ์) */
  org_rank: OrgRank;
  supervisor_id: string | null;
  updated_at: string | null;
};

export type OrgState = {
  nodes: OrgNode[];
  people: OrgPerson[];
  /** จำนวนโปรเจกต์ที่ผูกกับแต่ละโหนด (ProjectDepartment) */
  projectLinks: Record<string, number>;
};

export type OrgOp =
  | {
      op: "create_node";
      temp_id: string;
      name: string;
      node_type: OrgNodeType;
      parent: string | null;
      color?: string | null;
      head_user_id?: string | null;
    }
  | {
      op: "update_node";
      department_id: string;
      expected_updated_at?: string | null;
      name?: string;
      node_type?: OrgNodeType;
      color?: string | null;
      head_user_id?: string | null;
      sort_order?: number;
    }
  | { op: "move_node"; department_id: string; parent: string | null; expected_updated_at?: string | null }
  | { op: "set_active"; department_id: string; is_active: boolean; expected_updated_at?: string | null }
  | { op: "move_person"; user_id: string; department_id: string; expected_updated_at?: string | null }
  /** ผังบุคลากร: ระดับ และหัวหน้าโดยตรง (null = ไม่มีหัวหน้า) */
  | { op: "set_rank"; user_id: string; org_rank: OrgRank; expected_updated_at?: string | null }
  | { op: "set_supervisor"; user_id: string; supervisor_id: string | null; expected_updated_at?: string | null }
  /** ตำแหน่งกล่องบน canvas — x/y = null คือกลับไปจัดอัตโนมัติ (ไม่ตรวจ stale: ตำแหน่งชนกันไม่ทำให้ข้อมูลผิด) */
  | { op: "set_layout"; positions: OrgPosition[] };

export type OrgPosition = { department_id: string; x: number | null; y: number | null };

export type OrgIssue = { code: string; message: string; subject?: string };

/** โหนดใหม่ใน draft ใช้ temp_id ขึ้นต้นด้วยคำนี้ (server แทนด้วยรหัสจริงตอนบันทึก) */
export const TEMP_ID_PREFIX = "new:";
export const isTempId = (id: string | null | undefined) => !!id && id.startsWith(TEMP_ID_PREFIX);

const norm = (s: string) => s.trim().replace(/\s+/g, " ");

function cloneState(s: OrgState): OrgState {
  return {
    nodes: s.nodes.map((n) => ({ ...n })),
    people: s.people.map((p) => ({ ...p })),
    projectLinks: { ...s.projectLinks },
  };
}

/**
 * ใช้ ops ตามลำดับกับสถานะ (ไม่แก้ของเดิม) — op ที่อ้างถึงสิ่งที่ไม่มีอยู่จะถูกข้ามและรายงานใน issues
 */
export function applyOrgOps(base: OrgState, ops: readonly OrgOp[]): { state: OrgState; issues: OrgIssue[] } {
  const state = cloneState(base);
  const issues: OrgIssue[] = [];
  const nodeById = new Map(state.nodes.map((n) => [n.department_id, n]));
  const personById = new Map(state.people.map((p) => [p.id, p]));

  ops.forEach((o, i) => {
    const at = `op ${i + 1}`;
    if (o.op === "create_node") {
      if (!isTempId(o.temp_id) || nodeById.has(o.temp_id)) {
        issues.push({ code: "bad_temp_id", message: `${at}: invalid or duplicate new node id`, subject: o.temp_id });
        return;
      }
      const node: OrgNode = {
        department_id: o.temp_id,
        name: norm(o.name ?? ""),
        parent_department_id: o.parent || null,
        node_type: o.node_type,
        head_user_id: o.head_user_id || null,
        sort_order: 0,
        color: o.color || null,
        is_active: true,
        layout_x: null,
        layout_y: null,
        updated_at: null,
      };
      state.nodes.push(node);
      nodeById.set(node.department_id, node);
      return;
    }
    if (o.op === "move_person") {
      const p = personById.get(o.user_id);
      if (!p) {
        issues.push({ code: "unknown_person", message: `${at}: person not found`, subject: o.user_id });
        return;
      }
      p.department_id = o.department_id || null;
      return;
    }
    if (o.op === "set_rank" || o.op === "set_supervisor") {
      const p = personById.get(o.user_id);
      if (!p) {
        issues.push({ code: "unknown_person", message: `${at}: person not found`, subject: o.user_id });
        return;
      }
      if (o.op === "set_rank") p.org_rank = o.org_rank;
      else p.supervisor_id = o.supervisor_id || null;
      return;
    }
    if (o.op === "set_layout") {
      for (const pos of o.positions) {
        const target = nodeById.get(pos.department_id);
        if (!target) {
          issues.push({ code: "unknown_node", message: `${at}: unit not found`, subject: pos.department_id });
          continue;
        }
        const both = pos.x !== null && pos.y !== null;
        target.layout_x = both ? pos.x : null;
        target.layout_y = both ? pos.y : null;
      }
      return;
    }
    const n = nodeById.get(o.department_id);
    if (!n) {
      issues.push({ code: "unknown_node", message: `${at}: unit not found`, subject: o.department_id });
      return;
    }
    if (o.op === "move_node") n.parent_department_id = o.parent || null;
    else if (o.op === "set_active") n.is_active = o.is_active;
    else {
      if (o.name !== undefined) n.name = norm(o.name);
      if (o.node_type !== undefined) n.node_type = o.node_type;
      if (o.color !== undefined) n.color = o.color || null;
      if (o.head_user_id !== undefined) n.head_user_id = o.head_user_id || null;
      if (o.sort_order !== undefined) n.sort_order = o.sort_order;
    }
  });
  // ย้ายคน/ย้ายหน่วยจนหัวหน้าเดิมอยู่คนละแผนก → ปลดหัวหน้าอัตโนมัติ (แสดงในสรุปก่อนบันทึก)
  detachOutOfScope(base.nodes, base.people, state.nodes, state.people);
  return { state, issues };
}

/** กติกาของผังทั้งผัง — คืนรายการปัญหา (ว่าง = บันทึกได้) */
export function validateOrg(state: OrgState): OrgIssue[] {
  const issues: OrgIssue[] = [];
  const nodeById = new Map(state.nodes.map((n) => [n.department_id, n]));
  const label = (id: string) => nodeById.get(id)?.name || id;

  const parentOf = new Map(state.nodes.map((n) => [n.department_id, n.parent_department_id]));
  const cycle = findCycle(parentOf);
  if (cycle) {
    issues.push({ code: "cycle", message: `Units cannot be inside each other: ${cycle.map(label).join(" → ")}` });
  }

  const companies = state.nodes.filter((n) => n.node_type === "COMPANY");
  if (companies.length > 1) issues.push({ code: "many_companies", message: "There can be only one company unit" });

  const names = new Map<string, string>();
  for (const n of state.nodes) {
    if (!isOrgNodeType(n.node_type)) {
      issues.push({ code: "bad_type", message: `${n.name || n.department_id}: unknown unit type`, subject: n.department_id });
    }
    if (!n.name) issues.push({ code: "name_required", message: "Every unit needs a name", subject: n.department_id });
    else if (n.name.length > ORG_NAME_MAX) {
      issues.push({ code: "name_too_long", message: `${n.name.slice(0, 30)}…: name is longer than ${ORG_NAME_MAX} characters`, subject: n.department_id });
    } else {
      const key = n.name.toLowerCase();
      const other = names.get(key);
      if (other) issues.push({ code: "duplicate_name", message: `Two units are named "${n.name}"`, subject: n.department_id });
      else names.set(key, n.department_id);
    }

    const parent = n.parent_department_id ? nodeById.get(n.parent_department_id) : null;
    if (n.parent_department_id && !parent) {
      issues.push({ code: "unknown_parent", message: `${n.name}: parent unit not found`, subject: n.department_id });
    }
    if (n.node_type === "COMPANY" && n.parent_department_id) {
      issues.push({ code: "company_has_parent", message: `${n.name}: the company must be at the top`, subject: n.department_id });
    }
    if (parent && isOrgNodeType(parent.node_type) && isOrgNodeType(n.node_type) && ORG_NODE_RANK[parent.node_type] > ORG_NODE_RANK[n.node_type]) {
      issues.push({
        code: "bad_level",
        message: `${n.name}: a ${ORG_NODE_LABEL[n.node_type]} cannot be inside a ${ORG_NODE_LABEL[parent.node_type]}`,
        subject: n.department_id,
      });
    }
    if (parent && n.is_active && !parent.is_active) {
      issues.push({ code: "inactive_parent", message: `${n.name}: its parent unit "${parent.name}" is turned off`, subject: n.department_id });
    }
  }

  // ปิดโหนดได้เมื่อไม่มีคน โปรเจกต์ หรือหน่วยลูกที่ยังเปิดอยู่
  const kids = childrenMap(parentOf);
  const peopleIn = new Map<string, number>();
  for (const p of state.people) if (p.department_id) peopleIn.set(p.department_id, (peopleIn.get(p.department_id) ?? 0) + 1);
  for (const n of state.nodes) {
    if (n.is_active) continue;
    if ((kids.get(n.department_id) ?? []).some((c) => nodeById.get(c)?.is_active)) {
      issues.push({ code: "inactive_has_children", message: `${n.name}: move or turn off its sub-units first`, subject: n.department_id });
    }
    if ((peopleIn.get(n.department_id) ?? 0) > 0) {
      issues.push({ code: "inactive_has_people", message: `${n.name}: move its people to another unit first`, subject: n.department_id });
    }
    if ((state.projectLinks[n.department_id] ?? 0) > 0) {
      issues.push({ code: "inactive_has_projects", message: `${n.name}: still linked to ${state.projectLinks[n.department_id]} project(s)`, subject: n.department_id });
    }
  }

  // โปรเจกต์ผูกได้เฉพาะแผนก/ทีม — เปลี่ยนชนิดหน่วยที่มีโปรเจกต์เป็นบริษัท/ฝ่ายไม่ได้
  for (const n of state.nodes) {
    if ((state.projectLinks[n.department_id] ?? 0) > 0 && !ASSIGNABLE_NODE_TYPES.includes(n.node_type)) {
      issues.push({ code: "group_has_projects", message: `${n.name}: linked to projects, so it must stay a Department or Team`, subject: n.department_id });
    }
  }

  // พนักงานอยู่ได้เฉพาะแผนก/ทีมที่เปิดอยู่
  for (const p of state.people) {
    if (!p.department_id) continue;
    const n = nodeById.get(p.department_id);
    if (!n) {
      // department_id แบบเก่าที่จับคู่ไม่ได้ — ไม่ใช่ความผิดของการแก้ครั้งนี้ จึงไม่บล็อก
      continue;
    }
    if (!ASSIGNABLE_NODE_TYPES.includes(n.node_type)) {
      issues.push({ code: "person_in_group", message: `${p.name}: people can only be in a Department or Team (not "${n.name}")`, subject: p.id });
    }
  }

  // หัวหน้าต้องเป็นบัญชีที่ใช้งานได้
  const personById = new Map(state.people.map((p) => [p.id, p]));
  for (const n of state.nodes) {
    if (!n.head_user_id) continue;
    const head = personById.get(n.head_user_id);
    if (!head) issues.push({ code: "unknown_head", message: `${n.name}: head not found`, subject: n.department_id });
    else if (!head.active) issues.push({ code: "inactive_head", message: `${n.name}: ${head.name} is not an active account`, subject: n.department_id });
  }
  return issues;
}

/** ย้ายคนเข้าโหนดที่ปิดอยู่ (ตรวจแยก เพราะคนที่อยู่ในโหนดปิดอยู่แล้วจะถูกรายงานใน validateOrg) */
function movedIntoInactive(base: OrgState, next: OrgState): OrgIssue[] {
  const before = new Map(base.people.map((p) => [p.id, p.department_id]));
  const nodeById = new Map(next.nodes.map((n) => [n.department_id, n]));
  const out: OrgIssue[] = [];
  for (const p of next.people) {
    if (!p.department_id || before.get(p.id) === p.department_id) continue;
    const n = nodeById.get(p.department_id);
    if (!n) out.push({ code: "unknown_unit", message: `${p.name}: unit not found`, subject: p.id });
    else if (!n.is_active) out.push({ code: "moved_into_inactive", message: `${p.name}: "${n.name}" is turned off`, subject: p.id });
  }
  return out;
}

/** ใช้ ops + ตรวจทั้งหมดในครั้งเดียว */
export function checkOrgOps(base: OrgState, ops: readonly OrgOp[]): { state: OrgState; issues: OrgIssue[] } {
  const { state, issues } = applyOrgOps(base, ops);
  return {
    state,
    issues: [...issues, ...validateOrg(state), ...movedIntoInactive(base, state), ...validatePeople(state.nodes, state.people, base.people)],
  };
}

/**
 * op ที่แก้แถวซึ่งมีคนอื่นแก้ไปแล้ว (updated_at ไม่ตรงกับตอนที่เปิด draft) — ป้องกันเขียนทับกัน
 */
export function staleOrgOps(current: OrgState, ops: readonly OrgOp[]): string[] {
  const nodeAt = new Map(current.nodes.map((n) => [n.department_id, n.updated_at]));
  const personAt = new Map(current.people.map((p) => [p.id, p.updated_at]));
  const stale = new Set<string>();
  const same = (a: string | null | undefined, b: string | null | undefined) =>
    !a || !b || new Date(a).getTime() === new Date(b).getTime();
  for (const o of ops) {
    if (o.op === "create_node" || o.op === "set_layout") continue;
    if (o.op === "move_person" || o.op === "set_rank" || o.op === "set_supervisor") {
      if (!same(o.expected_updated_at, personAt.get(o.user_id))) stale.add(o.user_id);
    } else if (!isTempId(o.department_id) && !same(o.expected_updated_at, nodeAt.get(o.department_id))) {
      stale.add(o.department_id);
    }
  }
  return [...stale];
}

export type OrgChange = {
  kind: "node_created" | "node_updated" | "person_moved" | "layout_changed" | "rank_changed" | "supervisor_changed" | "supervisor_cleared";
  /** รหัสโหนด / ผู้ใช้ */
  id: string;
  subject: string;
  field: string;
  before: unknown;
  after: unknown;
};

/**
 * สรุปความต่างระหว่างสองสถานะ (ใช้แสดงในหน้าต่างยืนยัน และเก็บใน Audit Trail)
 * อิงผลลัพธ์จริง ไม่ใช่จำนวน op — แก้แล้ว Undo กลับเท่าเดิมจะไม่มีรายการ
 */
export function diffOrgStates(before: OrgState, after: OrgState): OrgChange[] {
  const out: OrgChange[] = [];
  const oldNode = new Map(before.nodes.map((n) => [n.department_id, n]));
  const nameOf = (s: OrgState, id: string | null) => (id ? s.nodes.find((n) => n.department_id === id)?.name ?? id : null);
  const personName = (s: OrgState, id: string | null) => (id ? s.people.find((p) => p.id === id)?.name ?? id : null);

  for (const n of after.nodes) {
    const o = oldNode.get(n.department_id);
    if (!o) {
      out.push({ kind: "node_created", id: n.department_id, subject: n.name, field: "created", before: null, after: `${ORG_NODE_LABEL[n.node_type]} under ${nameOf(after, n.parent_department_id) ?? "top level"}` });
      continue;
    }
    const fields: [string, unknown, unknown][] = [
      ["name", o.name, n.name],
      ["type", ORG_NODE_LABEL[o.node_type] ?? o.node_type, ORG_NODE_LABEL[n.node_type] ?? n.node_type],
      ["parent", nameOf(before, o.parent_department_id), nameOf(after, n.parent_department_id)],
      ["head", personName(before, o.head_user_id), personName(after, n.head_user_id)],
      ["color", o.color, n.color],
      ["order", o.sort_order, n.sort_order],
      ["active", o.is_active, n.is_active],
    ];
    for (const [field, b, a] of fields) {
      if (b !== a) out.push({ kind: "node_updated", id: n.department_id, subject: o.name, field, before: b, after: a });
    }
  }

  // ตำแหน่งบน canvas: สรุปเป็นรายการเดียว (ไม่แยกทีละกล่อง) — หน่วยใหม่นับใน node_created แล้ว
  const moved = after.nodes.filter((n) => {
    const o = oldNode.get(n.department_id);
    return o && ((o.layout_x ?? null) !== (n.layout_x ?? null) || (o.layout_y ?? null) !== (n.layout_y ?? null));
  });
  if (moved.length) {
    out.push({
      kind: "layout_changed",
      id: "layout",
      subject: "Positions",
      field: "layout",
      before: null,
      after: `${moved.length} unit${moved.length === 1 ? "" : "s"} moved`,
    });
  }

  const oldPerson = new Map(before.people.map((p) => [p.id, p]));
  for (const p of after.people) {
    const o = oldPerson.get(p.id);
    if (o && o.department_id !== p.department_id) {
      out.push({ kind: "person_moved", id: p.id, subject: p.name, field: "unit", before: nameOf(before, o.department_id), after: nameOf(after, p.department_id) });
    }
  }

  // ผังบุคลากร: ระดับ และหัวหน้า — หัวหน้าที่หลุดเพราะย้ายแผนก แยกเป็น supervisor_cleared ให้เห็นชัด
  const scopeBefore = (id: string | null) => departmentScopeOf(before.nodes, before.people.find((x) => x.id === id)?.department_id);
  const scopeAfter = (id: string | null) => departmentScopeOf(after.nodes, after.people.find((x) => x.id === id)?.department_id);
  for (const p of after.people) {
    const o = oldPerson.get(p.id);
    if (!o) continue;
    if (o.org_rank !== p.org_rank) {
      out.push({ kind: "rank_changed", id: p.id, subject: p.name, field: "rank", before: ORG_RANK_LABEL[o.org_rank] ?? o.org_rank, after: ORG_RANK_LABEL[p.org_rank] ?? p.org_rank });
    }
    if (o.supervisor_id !== p.supervisor_id) {
      const cleared =
        !p.supervisor_id && !!o.supervisor_id && scopeBefore(p.id) === scopeBefore(o.supervisor_id) && scopeAfter(p.id) !== scopeAfter(o.supervisor_id);
      out.push({
        kind: cleared ? "supervisor_cleared" : "supervisor_changed",
        id: p.id,
        subject: p.name,
        field: cleared ? "supervisor (cleared: different department now)" : "supervisor",
        before: personName(before, o.supervisor_id),
        after: personName(after, p.supervisor_id),
      });
    }
  }
  return out;
}

/** ชื่อฝ่าย (DIVISION) ที่ใกล้ที่สุดเหนือโหนดนี้ (รวมตัวเอง) — แทนคอลัมน์ User.division เดิม */
export function divisionNameOf(nodes: readonly Pick<OrgNode, "department_id" | "name" | "parent_department_id" | "node_type">[], deptId: string | null | undefined): string | null {
  if (!deptId) return null;
  const byId = new Map(nodes.map((n) => [n.department_id, n]));
  const self = byId.get(deptId);
  if (!self) return null;
  if (self.node_type === "DIVISION") return self.name;
  const parentOf = new Map(nodes.map((n) => [n.department_id, n.parent_department_id]));
  for (const a of ancestorsOf(parentOf, deptId)) {
    const n = byId.get(a);
    if (n?.node_type === "DIVISION") return n.name;
  }
  return null;
}
