import { describe, expect, it } from "vitest";
import { ancestorsOf, childrenMap, descendantsOf, findCycle, findCycleInEdges, wouldCreateCycle } from "@/utils/graph";
import {
  applyOrgOps,
  checkOrgOps,
  diffOrgStates,
  divisionNameOf,
  isTempId,
  staleOrgOps,
  validateOrg,
  type OrgNode,
  type OrgOp,
  type OrgPerson,
  type OrgState,
} from "@/utils/orgChanges";

// ผังทดสอบ: บริษัท → ฝ่าย → แผนก IT (มีคน 2 คน + โปรเจกต์ 3) / แผนก MD
const T0 = "2026-12-01T00:00:00.000Z";
const node = (id: string, over: Partial<OrgNode> = {}): OrgNode => ({
  department_id: id,
  name: id,
  parent_department_id: null,
  node_type: "DEPARTMENT",
  head_user_id: null,
  sort_order: 0,
  color: null,
  is_active: true,
  updated_at: T0,
  ...over,
});
const person = (id: string, dept: string | null, over: Partial<OrgPerson> = {}): OrgPerson => ({
  id,
  name: `Person ${id}`,
  department_id: dept,
  active: true,
  org_rank: "MEMBER",
  supervisor_id: null,
  updated_at: T0,
  ...over,
});
const base = (): OrgState => ({
  nodes: [
    node("CO", { name: "Company", node_type: "COMPANY" }),
    node("DIV", { name: "Design Division", node_type: "DIVISION", parent_department_id: "CO" }),
    node("IT", { parent_department_id: "DIV" }),
    node("MD", { parent_department_id: "DIV" }),
  ],
  people: [person("u1", "IT"), person("u2", "IT"), person("u3", "MD"), person("pending", null, { active: false })],
  projectLinks: { IT: 3 },
});
const codes = (issues: { code: string }[]) => issues.map((i) => i.code);

describe("graph utils", () => {
  const parentOf = new Map<string, string | null>([
    ["A", null],
    ["B", "A"],
    ["C", "B"],
    ["D", "A"],
  ]);

  it("ancestorsOf walks up to the root", () => {
    expect(ancestorsOf(parentOf, "C")).toEqual(["B", "A"]);
    expect(ancestorsOf(parentOf, "A")).toEqual([]);
  });

  it("ancestorsOf stops on a cycle", () => {
    const loop = new Map([["X", "Y"], ["Y", "X"]]);
    expect(ancestorsOf(loop, "X")).toEqual(["Y"]);
  });

  it("wouldCreateCycle detects self and descendant parents", () => {
    expect(wouldCreateCycle(parentOf, "A", "A")).toBe(true);
    expect(wouldCreateCycle(parentOf, "A", "C")).toBe(true);
    expect(wouldCreateCycle(parentOf, "C", "D")).toBe(false);
    expect(wouldCreateCycle(parentOf, "C", null)).toBe(false);
  });

  it("findCycle returns the loop path or null", () => {
    expect(findCycle(parentOf)).toBeNull();
    const loop = new Map<string, string | null>([["A", "C"], ["B", "A"], ["C", "B"], ["Z", null]]);
    const found = findCycle(loop);
    expect(found).not.toBeNull();
    expect(found![0]).toBe(found![found!.length - 1]);
    expect(new Set(found)).toEqual(new Set(["A", "B", "C"]));
  });

  it("childrenMap and descendantsOf", () => {
    const kids = childrenMap(parentOf);
    expect(kids.get("A")).toEqual(["B", "D"]);
    expect(descendantsOf(kids, "A").sort()).toEqual(["B", "C", "D"]);
    expect(descendantsOf(kids, "C")).toEqual([]);
  });

  it("descendantsOf is safe on cyclic data", () => {
    const kids = new Map([["A", ["B"]], ["B", ["A"]]]);
    expect(descendantsOf(kids, "A")).toEqual(["B"]);
  });

  it("findCycleInEdges finds directed cycles", () => {
    expect(findCycleInEdges([["a", "b"], ["b", "c"]])).toBeNull();
    expect(findCycleInEdges([["a", "b"], ["b", "c"], ["c", "a"]])).toEqual(["a", "b", "c", "a"]);
    expect(findCycleInEdges([["a", "a"]])).toEqual(["a", "a"]);
  });
});

describe("applyOrgOps", () => {
  it("does not mutate the base state", () => {
    const s = base();
    const snapshot = JSON.stringify(s);
    applyOrgOps(s, [{ op: "move_person", user_id: "u1", department_id: "MD" }, { op: "update_node", department_id: "IT", name: "IT 2" }]);
    expect(JSON.stringify(s)).toBe(snapshot);
  });

  it("creates nodes with temp ids and lets later ops reference them", () => {
    const { state, issues } = applyOrgOps(base(), [
      { op: "create_node", temp_id: "new:1", name: "  Dev   Team ", node_type: "TEAM", parent: "IT" },
      { op: "move_person", user_id: "u1", department_id: "new:1" },
    ]);
    expect(issues).toEqual([]);
    const created = state.nodes.find((n) => n.department_id === "new:1")!;
    expect(created).toMatchObject({ name: "Dev Team", parent_department_id: "IT", is_active: true, updated_at: null });
    expect(state.people.find((p) => p.id === "u1")!.department_id).toBe("new:1");
    expect(isTempId("new:1")).toBe(true);
    expect(isTempId("IT")).toBe(false);
  });

  it("reports bad temp ids, unknown nodes and people", () => {
    const { issues } = applyOrgOps(base(), [
      { op: "create_node", temp_id: "IT", name: "x", node_type: "TEAM", parent: null },
      { op: "create_node", temp_id: "new:1", name: "x", node_type: "TEAM", parent: null },
      { op: "create_node", temp_id: "new:1", name: "y", node_type: "TEAM", parent: null },
      { op: "move_node", department_id: "nope", parent: null },
      { op: "move_person", user_id: "ghost", department_id: "IT" },
    ]);
    expect(codes(issues)).toEqual(["bad_temp_id", "bad_temp_id", "unknown_node", "unknown_person"]);
  });

  it("applies update/move/active fields", () => {
    const { state } = applyOrgOps(base(), [
      { op: "update_node", department_id: "MD", name: "Mech Design", color: "#000000", head_user_id: "u3", sort_order: 2 },
      { op: "move_node", department_id: "MD", parent: "CO" },
      { op: "set_active", department_id: "MD", is_active: false },
    ]);
    expect(state.nodes.find((n) => n.department_id === "MD")).toMatchObject({
      name: "Mech Design",
      color: "#000000",
      head_user_id: "u3",
      sort_order: 2,
      parent_department_id: "CO",
      is_active: false,
    });
  });
});

describe("validateOrg rules", () => {
  const issuesAfter = (ops: OrgOp[]) => codes(checkOrgOps(base(), ops).issues);

  it("a valid org has no issues", () => {
    expect(validateOrg(base())).toEqual([]);
  });

  it("blocks cycles", () => {
    expect(issuesAfter([{ op: "move_node", department_id: "DIV", parent: "IT" }])).toContain("cycle");
  });

  it("allows only one company, at the top", () => {
    expect(issuesAfter([{ op: "create_node", temp_id: "new:1", name: "Co 2", node_type: "COMPANY", parent: null }])).toContain("many_companies");
    expect(issuesAfter([{ op: "move_node", department_id: "CO", parent: "IT" }])).toContain("company_has_parent");
  });

  it("checks names: required, length, duplicates (case-insensitive)", () => {
    expect(issuesAfter([{ op: "update_node", department_id: "MD", name: "   " }])).toContain("name_required");
    expect(issuesAfter([{ op: "update_node", department_id: "MD", name: "x".repeat(121) }])).toContain("name_too_long");
    expect(issuesAfter([{ op: "update_node", department_id: "MD", name: "it" }])).toContain("duplicate_name");
  });

  it("rejects unknown types and parents", () => {
    const s = base();
    s.nodes.push(node("BAD", { node_type: "SQUAD" as never }), node("ORPHAN", { parent_department_id: "missing" }));
    expect(codes(validateOrg(s))).toEqual(expect.arrayContaining(["bad_type", "unknown_parent"]));
  });

  it("enforces level order (a division cannot sit inside a team)", () => {
    expect(
      issuesAfter([
        { op: "create_node", temp_id: "new:t", name: "Team", node_type: "TEAM", parent: "MD" },
        { op: "create_node", temp_id: "new:d", name: "Div 2", node_type: "DIVISION", parent: "new:t" },
      ]),
    ).toContain("bad_level");
    // same rank is allowed (department inside department)
    expect(issuesAfter([{ op: "move_node", department_id: "MD", parent: "IT" }])).toEqual([]);
  });

  it("turning a unit off needs it empty", () => {
    expect(issuesAfter([{ op: "set_active", department_id: "IT", is_active: false }])).toEqual(
      expect.arrayContaining(["inactive_has_people", "inactive_has_projects"]),
    );
    expect(issuesAfter([{ op: "set_active", department_id: "DIV", is_active: false }])).toEqual(
      expect.arrayContaining(["inactive_has_children", "inactive_parent"]),
    );
    // empty unit can be turned off
    expect(
      issuesAfter([
        { op: "move_person", user_id: "u3", department_id: "IT" },
        { op: "set_active", department_id: "MD", is_active: false },
      ]),
    ).toEqual([]);
  });

  it("projects and people only in departments/teams", () => {
    expect(issuesAfter([{ op: "update_node", department_id: "IT", node_type: "DIVISION" }])).toEqual(
      expect.arrayContaining(["group_has_projects", "person_in_group"]),
    );
    expect(issuesAfter([{ op: "move_person", user_id: "u3", department_id: "DIV" }])).toContain("person_in_group");
  });

  it("cannot move people into a turned-off or unknown unit", () => {
    const s = base();
    s.nodes.push(node("OLD", { parent_department_id: "DIV", is_active: false }));
    expect(codes(checkOrgOps(s, [{ op: "move_person", user_id: "u3", department_id: "OLD" }]).issues)).toContain("moved_into_inactive");
    expect(codes(checkOrgOps(base(), [{ op: "move_person", user_id: "u3", department_id: "ghost" }]).issues)).toContain("unknown_unit");
  });

  it("legacy unmatched department ids are not blocked", () => {
    const s = base();
    s.people.push(person("legacy", "OLD-CODE"));
    expect(validateOrg(s)).toEqual([]);
  });

  it("head must be an active, known account", () => {
    expect(issuesAfter([{ op: "update_node", department_id: "IT", head_user_id: "pending" }])).toContain("inactive_head");
    expect(issuesAfter([{ op: "update_node", department_id: "IT", head_user_id: "ghost" }])).toContain("unknown_head");
    expect(issuesAfter([{ op: "update_node", department_id: "IT", head_user_id: "u1" }])).toEqual([]);
  });
});

describe("staleOrgOps", () => {
  it("flags rows changed since the draft was opened", () => {
    const later = "2026-12-02T00:00:00.000Z";
    const current = base();
    current.nodes.find((n) => n.department_id === "MD")!.updated_at = later;
    current.people.find((p) => p.id === "u1")!.updated_at = later;
    const ops: OrgOp[] = [
      { op: "update_node", department_id: "MD", name: "x", expected_updated_at: T0 },
      { op: "update_node", department_id: "IT", name: "y", expected_updated_at: T0 },
      { op: "move_person", user_id: "u1", department_id: "MD", expected_updated_at: T0 },
      { op: "move_person", user_id: "u2", department_id: "MD", expected_updated_at: T0 },
      { op: "move_node", department_id: "new:1", parent: null },
      { op: "create_node", temp_id: "new:2", name: "z", node_type: "TEAM", parent: null },
    ];
    expect(staleOrgOps(current, ops).sort()).toEqual(["MD", "u1"]);
  });

  it("same instant in different formats is not stale; missing expected is not stale", () => {
    expect(staleOrgOps(base(), [{ op: "update_node", department_id: "IT", name: "x", expected_updated_at: "2026-12-01T07:00:00+07:00" }])).toEqual([]);
    expect(staleOrgOps(base(), [{ op: "update_node", department_id: "IT", name: "x" }])).toEqual([]);
  });
});

describe("diffOrgStates", () => {
  it("lists created nodes, field changes and moved people by name", () => {
    const before = base();
    const { state } = applyOrgOps(before, [
      { op: "create_node", temp_id: "new:1", name: "QA Team", node_type: "TEAM", parent: "IT" },
      { op: "update_node", department_id: "MD", name: "Mech", head_user_id: "u3" },
      { op: "move_person", user_id: "u1", department_id: "MD" },
    ]);
    const changes = diffOrgStates(before, state);
    expect(changes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "node_created", subject: "QA Team", after: "Team under IT" }),
        expect.objectContaining({ kind: "node_updated", subject: "MD", field: "name", before: "MD", after: "Mech" }),
        expect.objectContaining({ kind: "node_updated", subject: "MD", field: "head", before: null, after: "Person u3" }),
        expect.objectContaining({ kind: "person_moved", subject: "Person u1", before: "IT", after: "Mech" }),
      ]),
    );
    expect(changes).toHaveLength(4);
  });

  it("an edit that is undone produces no change", () => {
    const before = base();
    const { state } = applyOrgOps(before, [
      { op: "update_node", department_id: "MD", name: "Tmp" },
      { op: "update_node", department_id: "MD", name: "MD" },
      { op: "move_person", user_id: "u1", department_id: "MD" },
      { op: "move_person", user_id: "u1", department_id: "IT" },
    ]);
    expect(diffOrgStates(before, state)).toEqual([]);
  });
});

describe("divisionNameOf", () => {
  const nodes = base().nodes;
  it("returns the nearest division above (or self)", () => {
    expect(divisionNameOf(nodes, "IT")).toBe("Design Division");
    expect(divisionNameOf(nodes, "DIV")).toBe("Design Division");
  });
  it("returns null when there is none", () => {
    expect(divisionNameOf(nodes, "CO")).toBeNull();
    expect(divisionNameOf(nodes, null)).toBeNull();
    expect(divisionNameOf(nodes, "missing")).toBeNull();
  });
});
