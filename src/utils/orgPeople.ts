import { ORG_RANK_LABEL, ORG_RANK_ORDER, type OrgNodeType, type OrgRank } from "@/constants/org";
import { ancestorsOf, findCycle } from "@/utils/graph";

/**
 * ผังบุคลากร (pure) — ใช้ทั้งหน้าเว็บ (ตรวจทันทีตอนลาก) และ server (ตรวจซ้ำก่อนบันทึก)
 *  - ขอบเขตแผนก: DEPARTMENT ที่ใกล้ที่สุด (รวมตัวเอง) + ทุก TEAM ข้างใต้
 *  - หัวหน้าต้องอยู่ขอบเขตเดียวกัน, ระดับสูงกว่า (ข้ามระดับได้), ห้ามตัวเอง, ห้ามวน
 *  - ใช้แสดงผลเท่านั้น: ไม่มีผลต่อสิทธิ์ใดๆ
 */

type ScopeNode = { department_id: string; parent_department_id: string | null; node_type: OrgNodeType };
export type RankedPerson = {
  id: string;
  name: string;
  department_id: string | null;
  active: boolean;
  org_rank: OrgRank;
  supervisor_id: string | null;
};
export type PeopleIssue = { code: string; message: string; subject?: string };

/** ขอบเขตแผนกของหน่วย: DEPARTMENT ใกล้สุด → ไม่มีให้ใช้ TEAM บนสุดในสายนั้น → ไม่มีให้ใช้ตัวเอง */
export function departmentScopeOf(nodes: readonly ScopeNode[], deptId: string | null | undefined): string | null {
  if (!deptId) return null;
  const byId = new Map(nodes.map((n) => [n.department_id, n]));
  if (!byId.has(deptId)) return deptId;
  const parentOf = new Map(nodes.map((n) => [n.department_id, n.parent_department_id]));
  const chain = [deptId, ...ancestorsOf(parentOf, deptId)];
  const dept = chain.find((id) => byId.get(id)?.node_type === "DEPARTMENT");
  if (dept) return dept;
  const teams = chain.filter((id) => byId.get(id)?.node_type === "TEAM");
  return teams.length ? teams[teams.length - 1] : deptId;
}

/** ขอบเขตของทุกคน (คำนวณครั้งเดียว) */
export function scopeMap(nodes: readonly ScopeNode[], people: readonly Pick<RankedPerson, "id" | "department_id">[]): Map<string, string | null> {
  const cache = new Map<string, string | null>();
  const out = new Map<string, string | null>();
  for (const p of people) {
    const key = p.department_id ?? "";
    if (!cache.has(key)) cache.set(key, departmentScopeOf(nodes, p.department_id));
    out.set(p.id, cache.get(key) ?? null);
  }
  return out;
}

export const outranks = (a: OrgRank, b: OrgRank) => ORG_RANK_ORDER[a] < ORG_RANK_ORDER[b];

/**
 * ตรวจหนึ่งความสัมพันธ์ "supervisorId เป็นหัวหน้าของ personId" — ใช้ตอนลากเส้นบนผัง (ขอบแดงทันที)
 * คืนข้อความปัญหาแรกที่เจอ หรือ null = ตั้งได้
 */
export function supervisorProblem(
  nodes: readonly ScopeNode[],
  people: readonly RankedPerson[],
  personId: string,
  supervisorId: string
): string | null {
  const byId = new Map(people.map((p) => [p.id, p]));
  const person = byId.get(personId);
  const sup = byId.get(supervisorId);
  if (!person || !sup) return "Person not found";
  if (personId === supervisorId) return "A person cannot report to themselves";
  if (!sup.active) return `${sup.name} is not an active account`;
  if (!outranks(sup.org_rank, person.org_rank)) {
    return `${ORG_RANK_LABEL[sup.org_rank]} cannot supervise ${ORG_RANK_LABEL[person.org_rank]} — the supervisor must rank higher`;
  }
  const ps = departmentScopeOf(nodes, person.department_id);
  if (!ps || ps !== departmentScopeOf(nodes, sup.department_id)) return "The supervisor must be in the same department";
  const parentOf = new Map(people.map((p) => [p.id, p.id === personId ? supervisorId : p.supervisor_id]));
  if (findCycle(parentOf)) return `${sup.name} already reports to ${person.name}`;
  return null;
}

/**
 * ย้ายคน / ย้ายหน่วยแล้ว ความสัมพันธ์เดิมที่กลายเป็นคนละแผนก → ปลดออกอัตโนมัติ (แก้ next โดยตรง)
 * ความสัมพันธ์ใหม่ที่ข้ามแผนกไม่ถูกปลด — รายงานเป็นปัญหาใน validatePeople แทน
 * คืนรายชื่อคนที่ถูกปลดหัวหน้า
 */
export function detachOutOfScope(
  baseNodes: readonly ScopeNode[],
  basePeople: readonly RankedPerson[],
  nextNodes: readonly ScopeNode[],
  nextPeople: RankedPerson[]
): string[] {
  const before = new Map(basePeople.map((p) => [p.id, p]));
  const beforeScope = scopeMap(baseNodes, basePeople);
  const afterScope = scopeMap(nextNodes, nextPeople);
  const detached: string[] = [];
  for (const p of nextPeople) {
    if (!p.supervisor_id) continue;
    const old = before.get(p.id);
    if (!old || old.supervisor_id !== p.supervisor_id) continue; // ความสัมพันธ์ใหม่ → ตรวจใน validatePeople
    const wasSame = beforeScope.get(p.id) !== null && beforeScope.get(p.id) === beforeScope.get(p.supervisor_id);
    const isSame = afterScope.get(p.id) !== null && afterScope.get(p.id) === afterScope.get(p.supervisor_id);
    if (wasSame && !isSame) {
      p.supervisor_id = null;
      detached.push(p.id);
    }
  }
  return detached;
}

/** กติกาสายบังคับบัญชาทั้งผัง (หลังใช้ ops) — base ใช้แยกความสัมพันธ์เดิมกับที่เพิ่งตั้ง */
export function validatePeople(nodes: readonly ScopeNode[], people: readonly RankedPerson[], basePeople: readonly RankedPerson[]): PeopleIssue[] {
  const issues: PeopleIssue[] = [];
  const byId = new Map(people.map((p) => [p.id, p]));
  const before = new Map(basePeople.map((p) => [p.id, p]));
  const scopes = scopeMap(nodes, people);

  const cycle = findCycle(new Map(people.map((p) => [p.id, p.supervisor_id])));
  if (cycle) {
    issues.push({ code: "supervisor_cycle", message: `Reporting lines cannot loop: ${cycle.map((id) => byId.get(id)?.name ?? id).join(" → ")}` });
  }

  for (const p of people) {
    if (!p.supervisor_id) continue;
    const old = before.get(p.id);
    const changed = !old || old.supervisor_id !== p.supervisor_id || old.org_rank !== p.org_rank || old.department_id !== p.department_id;
    const sup = byId.get(p.supervisor_id);
    const supChanged = sup ? (() => {
      const o = before.get(sup.id);
      return !o || o.org_rank !== sup.org_rank || o.department_id !== sup.department_id;
    })() : true;
    // ข้อมูลเดิมที่ไม่ได้แตะในครั้งนี้ ไม่บล็อกการบันทึก
    if (!changed && !supChanged) continue;

    if (p.supervisor_id === p.id) {
      issues.push({ code: "supervisor_self", message: `${p.name}: cannot report to themselves`, subject: p.id });
      continue;
    }
    if (!sup) {
      issues.push({ code: "unknown_supervisor", message: `${p.name}: supervisor not found`, subject: p.id });
      continue;
    }
    if (changed && old?.supervisor_id !== p.supervisor_id && !sup.active) {
      issues.push({ code: "supervisor_inactive", message: `${p.name}: ${sup.name} is not an active account`, subject: p.id });
    }
    if (!outranks(sup.org_rank, p.org_rank)) {
      issues.push({
        code: "rank_inversion",
        message: `${p.name} (${ORG_RANK_LABEL[p.org_rank]}) cannot report to ${sup.name} (${ORG_RANK_LABEL[sup.org_rank]}) — the supervisor must rank higher`,
        subject: p.id,
      });
    }
    const s = scopes.get(p.id);
    if (!s || s !== scopes.get(sup.id)) {
      issues.push({ code: "supervisor_other_dept", message: `${p.name}: ${sup.name} is in another department`, subject: p.id });
    }
  }
  return issues;
}

export type PeopleTree = {
  /** คนในแผนกที่ไม่มีหัวหน้าในแผนกนี้ (เรียงระดับสูงก่อน) */
  roots: string[];
  /** หัวหน้า → ลูกน้อง (เรียงระดับสูงก่อน แล้วตามชื่อ) */
  children: Map<string, string[]>;
  /** ทุกคนในขอบเขตนี้ */
  members: string[];
};

const byRankThenName = (a: Pick<RankedPerson, "org_rank" | "name">, b: Pick<RankedPerson, "org_rank" | "name">) =>
  ORG_RANK_ORDER[a.org_rank] - ORG_RANK_ORDER[b.org_rank] || a.name.localeCompare(b.name);

/** ต้นไม้คนในหนึ่งแผนก (ขอบเขต scopeId) — ข้อมูลมีวงก็ไม่พัง (ตัดที่จุดวน) */
export function buildPeopleTree(nodes: readonly ScopeNode[], people: readonly RankedPerson[], scopeId: string): PeopleTree {
  const scopes = scopeMap(nodes, people);
  const inScope = people.filter((p) => scopes.get(p.id) === scopeId).sort(byRankThenName);
  const ids = new Set(inScope.map((p) => p.id));
  const children = new Map<string, string[]>();
  const roots: string[] = [];
  for (const p of inScope) {
    if (p.supervisor_id && p.supervisor_id !== p.id && ids.has(p.supervisor_id)) {
      children.set(p.supervisor_id, [...(children.get(p.supervisor_id) ?? []), p.id]);
    } else roots.push(p.id);
  }
  // วนกันเอง (ไม่ควรเกิดเพราะ DB มี trigger) → ไม่มีใครเป็น root; เอาคนแรกของวงขึ้นเป็น root
  const reachable = new Set<string>();
  const walk = (id: string) => {
    if (reachable.has(id)) return;
    reachable.add(id);
    for (const c of children.get(id) ?? []) walk(c);
  };
  roots.forEach(walk);
  for (const p of inScope) {
    if (reachable.has(p.id)) continue;
    roots.push(p.id);
    if (p.supervisor_id) children.set(p.supervisor_id, (children.get(p.supervisor_id) ?? []).filter((c) => c !== p.id));
    walk(p.id);
  }
  return { roots, children, members: inScope.map((p) => p.id) };
}

/** จำนวนคนแต่ละระดับ (เฉพาะบัญชีที่ใช้งานได้) */
export function rankCounts(people: readonly Pick<RankedPerson, "org_rank" | "active">[]): Record<OrgRank, number> {
  const out: Record<OrgRank, number> = { MANAGER: 0, ASST_MANAGER: 0, TEAM_LEADER: 0, MEMBER: 0 };
  for (const p of people) if (p.active) out[p.org_rank] += 1;
  return out;
}
