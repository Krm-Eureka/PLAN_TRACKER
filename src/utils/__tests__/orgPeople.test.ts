import { describe, expect, it } from "vitest";
import type { OrgNodeType, OrgRank } from "@/constants/org";
import {
  buildPeopleTree,
  departmentScopeOf,
  detachOutOfScope,
  rankCounts,
  supervisorProblem,
  validatePeople,
  type RankedPerson,
} from "@/utils/orgPeople";
import { checkOrgOps, diffOrgStates, type OrgState } from "@/utils/orgChanges";
import { PEOPLE_BOX, UNASSIGNED_HEADER_ID, busPath, layoutPeople } from "@/utils/orgPeopleLayout";

// ผัง: CO → DIV → IT (แผนก) → NET (ทีม) / MD (แผนก)
const n = (department_id: string, node_type: OrgNodeType, parent_department_id: string | null = null) => ({ department_id, node_type, parent_department_id });
const nodes = [n("CO", "COMPANY"), n("DIV", "DIVISION", "CO"), n("IT", "DEPARTMENT", "DIV"), n("NET", "TEAM", "IT"), n("MD", "DEPARTMENT", "DIV"), n("LOOSE", "TEAM", "DIV")];
const p = (id: string, department_id: string | null, org_rank: OrgRank = "MEMBER", supervisor_id: string | null = null, active = true): RankedPerson => ({
  id,
  name: id,
  department_id,
  org_rank,
  supervisor_id,
  active,
});
const people = () => [
  p("mgr", "IT", "MANAGER"),
  p("asst", "IT", "ASST_MANAGER", "mgr"),
  p("tl", "NET", "TEAM_LEADER", "asst"),
  p("m1", "NET", "MEMBER", "tl"),
  p("m2", "NET", "MEMBER", "tl"),
  p("md-mgr", "MD", "MANAGER"),
];

describe("departmentScopeOf", () => {
  it("teams belong to the nearest department", () => {
    expect(departmentScopeOf(nodes, "NET")).toBe("IT");
    expect(departmentScopeOf(nodes, "IT")).toBe("IT");
    expect(departmentScopeOf(nodes, "LOOSE")).toBe("LOOSE");
    expect(departmentScopeOf(nodes, null)).toBeNull();
    expect(departmentScopeOf(nodes, "LEGACY")).toBe("LEGACY");
  });
});

describe("supervisorProblem", () => {
  const all = people();
  it("allows skip-level (Manager → Member) within the department, team included", () => {
    expect(supervisorProblem(nodes, all, "m1", "mgr")).toBeNull();
    expect(supervisorProblem(nodes, all, "tl", "mgr")).toBeNull();
  });
  it("blocks self, lower or equal rank, another department, inactive and cycles", () => {
    expect(supervisorProblem(nodes, all, "mgr", "mgr")).toMatch(/themselves/);
    expect(supervisorProblem(nodes, all, "mgr", "m1")).toMatch(/must rank higher/);
    expect(supervisorProblem(nodes, [...all, p("m3", "NET")], "m1", "m3")).toMatch(/must rank higher/);
    expect(supervisorProblem(nodes, all, "m1", "md-mgr")).toMatch(/same department/);
    expect(supervisorProblem(nodes, [...all, p("off", "IT", "MANAGER", null, false)], "m1", "off")).toMatch(/not an active account/);
    // tl รายงาน asst อยู่แล้ว: ให้ asst รายงาน tl = วน (แต่ระดับก็ผิดด้วย) — ทดสอบวนด้วยระดับที่ถูก
    const cyc = [p("a", "IT", "MANAGER", "b"), p("b", "IT", "MANAGER")];
    expect(supervisorProblem(nodes, cyc.map((x) => ({ ...x, org_rank: x.id === "b" ? "ASST_MANAGER" : "MANAGER" })), "b", "a")).toMatch(/already reports/);
  });
});

describe("validatePeople", () => {
  it("flags rank inversion and other-department supervisors that were just set", () => {
    const base = people();
    const next = base.map((x) => (x.id === "mgr" ? { ...x, org_rank: "MEMBER" as const } : x.id === "md-mgr" ? x : x));
    const codes = validatePeople(nodes, next, base).map((i) => i.code);
    expect(codes).toContain("rank_inversion");
    const cross = base.map((x) => (x.id === "m1" ? { ...x, supervisor_id: "md-mgr" } : x));
    expect(validatePeople(nodes, cross, base).map((i) => i.code)).toEqual(["supervisor_other_dept"]);
  });
  it("does not block on untouched data", () => {
    const legacy = [p("x", "IT", "MEMBER", "y"), p("y", "IT", "MEMBER")];
    expect(validatePeople(nodes, legacy, legacy)).toEqual([]);
  });
  it("detects cycles", () => {
    const base = [p("a", "IT", "MANAGER"), p("b", "IT", "ASST_MANAGER", "a")];
    const next = [p("a", "IT", "MANAGER", "b"), p("b", "IT", "ASST_MANAGER", "a")];
    expect(validatePeople(nodes, next, base).map((i) => i.code)).toContain("supervisor_cycle");
  });
});

describe("moving people across departments", () => {
  it("clears the moved person's supervisor and their old subordinates", () => {
    const base = people();
    const next = base.map((x) => (x.id === "tl" ? { ...x, department_id: "MD" } : { ...x }));
    const cleared = detachOutOfScope(nodes, base, nodes, next);
    expect(cleared.sort()).toEqual(["m1", "m2", "tl"]);
    expect(next.find((x) => x.id === "tl")?.supervisor_id).toBeNull();
  });
  it("moving inside the department (team ↔ department) keeps reporting lines", () => {
    const base = people();
    const next = base.map((x) => (x.id === "m1" ? { ...x, department_id: "IT" } : { ...x }));
    expect(detachOutOfScope(nodes, base, nodes, next)).toEqual([]);
  });
  it("shows up in the change set as supervisor_cleared, and the result passes validation", () => {
    const state: OrgState = {
      nodes: nodes.map((x) => ({ ...x, name: x.department_id, head_user_id: null, sort_order: 0, color: null, is_active: true, updated_at: null })),
      people: people().map((x) => ({ ...x, updated_at: null })),
      projectLinks: {},
    };
    const { state: next, issues } = checkOrgOps(state, [{ op: "move_person", user_id: "tl", department_id: "MD" }]);
    expect(issues).toEqual([]);
    const kinds = diffOrgStates(state, next).map((c) => `${c.kind}:${c.id}`);
    expect(kinds).toEqual(expect.arrayContaining(["person_moved:tl", "supervisor_cleared:tl", "supervisor_cleared:m1", "supervisor_cleared:m2"]));
  });
  it("set_rank / set_supervisor ops apply and are diffed", () => {
    const state: OrgState = {
      nodes: nodes.map((x) => ({ ...x, name: x.department_id, head_user_id: null, sort_order: 0, color: null, is_active: true, updated_at: null })),
      people: people().map((x) => ({ ...x, updated_at: null })),
      projectLinks: {},
    };
    const { state: next, issues } = checkOrgOps(state, [
      { op: "set_rank", user_id: "m1", org_rank: "TEAM_LEADER" },
      { op: "set_supervisor", user_id: "m1", supervisor_id: "asst" },
    ]);
    expect(issues).toEqual([]);
    expect(diffOrgStates(state, next).map((c) => c.kind)).toEqual(["rank_changed", "supervisor_changed"]);
    const bad = checkOrgOps(state, [{ op: "set_supervisor", user_id: "mgr", supervisor_id: "m1" }]);
    expect(bad.issues.map((i) => i.code)).toContain("rank_inversion");
  });
});

describe("buildPeopleTree + rankCounts", () => {
  it("builds the department tree with teams, highest rank first", () => {
    const t = buildPeopleTree(nodes, people(), "IT");
    expect(t.roots).toEqual(["mgr"]);
    expect(t.children.get("tl")).toEqual(["m1", "m2"]);
    expect(t.members.sort()).toEqual(["asst", "m1", "m2", "mgr", "tl"]);
    expect(rankCounts(people().filter((x) => x.department_id === "NET"))).toEqual({ MANAGER: 0, ASST_MANAGER: 0, TEAM_LEADER: 1, MEMBER: 2 });
  });
  it("survives a loop in old data", () => {
    const t = buildPeopleTree(nodes, [p("a", "IT", "MANAGER", "b"), p("b", "IT", "MANAGER", "a")], "IT");
    expect(t.roots.length).toBe(1);
    expect(t.members.length).toBe(2);
  });
});

describe("layoutPeople", () => {
  const all = [...people(), p("m4", "IT", "MEMBER", "mgr"), p("free", "IT")];
  const map = new Map(all.map((x) => [x.id, x]));
  const tree = buildPeopleTree(nodes, all, "IT");

  it("rows follow rank; members stack in one column with a shared bus line", () => {
    const L = layoutPeople(tree, map);
    const y = (id: string) => L.positions.get(id)!.y;
    expect(y("mgr")).toBeLessThan(y("asst"));
    expect(y("asst")).toBeLessThan(y("tl"));
    expect(L.positions.get("m1")!.x).toBe(L.positions.get("m2")!.x);
    expect(y("m2")).toBeGreaterThan(y("m1"));
    const bus = L.edges.filter((e) => e.kind === "bus" && e.source === "tl");
    expect(bus.map((e) => e.target)).toEqual(["m1", "m2"]);
    expect(new Set(bus.map((e) => (e.kind === "bus" ? e.busX : 0))).size).toBe(1);
    // ไม่มีเส้น member → member
    expect(L.edges.some((e) => e.source === "m1" || e.source === "m2")).toBe(false);
    expect(L.edges).toContainEqual({ kind: "step", source: "mgr", target: "asst" });
  });

  it("no boxes overlap", () => {
    const L = layoutPeople(tree, map);
    const boxes = [...L.positions.values()];
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        const overlap = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
        expect(overlap).toBe(false);
      }
  });

  it("members without a supervisor go to a separate column", () => {
    const L = layoutPeople(tree, map);
    expect(L.unassigned).toEqual(["free"]);
    expect(L.positions.has(UNASSIGNED_HEADER_ID)).toBe(true);
  });

  it("collapsing hides members and narrows the block", () => {
    const open = layoutPeople(tree, map);
    const shut = layoutPeople(tree, map, new Set(["tl", "mgr"]));
    expect(shut.positions.has("m1")).toBe(false);
    expect(shut.hiddenMembers.get("tl")).toBe(2);
    expect(shut.memberCount.get("tl")).toBe(2);
    expect(shut.width).toBeLessThan(open.width);
  });

  it("bus path goes down, across to the bus, down, then into the card's left side", () => {
    expect(busPath(100, 68, 30, 52, 200)).toBe(`M 100 68 V ${68 + PEOPLE_BOX.rowGap / 4} H 30 V 200 H 52`);
  });
});
