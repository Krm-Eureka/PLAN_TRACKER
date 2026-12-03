import { describe, expect, it } from "vitest";
import { ORG_BOX, ORG_ROW_SLOTS, autoLayout, connectionProblem, resolveLayout } from "@/utils/orgLayout";
import { applyOrgOps, diffOrgStates, staleOrgOps, type OrgNode, type OrgState } from "@/utils/orgChanges";
import { orgChangeSetPayload } from "@/lib/validation";

const node = (id: string, parent: string | null = null, over: Partial<OrgNode> = {}): OrgNode => ({
  department_id: id,
  name: id,
  parent_department_id: parent,
  node_type: "DEPARTMENT",
  head_user_id: null,
  sort_order: 0,
  color: null,
  is_active: true,
  layout_x: null,
  layout_y: null,
  updated_at: "2026-12-01T00:00:00.000Z",
  ...over,
});

// CO → DIV → (IT → (Dev, Ops), MD)
const tree = () => [
  node("CO", null, { node_type: "COMPANY" }),
  node("DIV", "CO", { node_type: "DIVISION" }),
  node("IT", "DIV"),
  node("MD", "DIV"),
  node("Dev", "IT", { node_type: "TEAM" }),
  node("Ops", "IT", { node_type: "TEAM" }),
];

const overlaps = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.abs(a.x - b.x) < ORG_BOX.width && Math.abs(a.y - b.y) < ORG_BOX.height;

describe("autoLayout", () => {
  it("places parents above children, centred over them", () => {
    const pos = autoLayout(tree());
    expect(pos.get("DIV")!.y).toBeGreaterThan(pos.get("CO")!.y);
    expect(pos.get("Dev")!.y).toBeGreaterThan(pos.get("IT")!.y);
    expect(pos.get("IT")!.x).toBe((pos.get("Dev")!.x + pos.get("Ops")!.x) / 2);
    expect(pos.get("CO")!.x).toBe(pos.get("DIV")!.x);
  });

  it("never overlaps boxes", () => {
    const nodes = [...tree(), node("A"), node("B"), node("C", "A"), node("D", "A"), node("E", "MD")];
    const pos = [...autoLayout(nodes).values()];
    for (let i = 0; i < pos.length; i++) for (let j = i + 1; j < pos.length; j++) expect(overlaps(pos[i], pos[j])).toBe(false);
  });

  it("is deterministic and follows sort order then name", () => {
    const a = autoLayout(tree());
    const b = autoLayout([...tree()].reverse());
    expect([...a.entries()].sort()).toEqual([...b.entries()].sort());
    const ordered = autoLayout([node("P"), node("z", "P", { sort_order: 0 }), node("a", "P", { sort_order: 1 })]);
    expect(ordered.get("z")!.x).toBeLessThan(ordered.get("a")!.x);
  });

  it("wraps many top-level units into rows of ORG_ROW_SLOTS", () => {
    const flat = Array.from({ length: 19 }, (_, i) => node(`D${String(i).padStart(2, "0")}`));
    const pos = autoLayout(flat);
    const rows = new Map<number, number>();
    for (const p of pos.values()) rows.set(p.y, (rows.get(p.y) ?? 0) + 1);
    expect([...rows.values()]).toEqual([ORG_ROW_SLOTS, ORG_ROW_SLOTS, ORG_ROW_SLOTS, 1]);
    const xs = [...pos.values()].map((p) => p.x);
    expect(Math.max(...xs)).toBe((ORG_ROW_SLOTS - 1) * (ORG_BOX.width + ORG_BOX.gapX));
    const all = [...pos.values()];
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) expect(overlaps(all[i], all[j])).toBe(false);
  });

  it("a wide tree gets its own row and the next row starts below its deepest level", () => {
    const wide = [node("W"), ...Array.from({ length: 8 }, (_, i) => node(`w${i}`, "W", { node_type: "TEAM" })), node("A", null, { sort_order: 1 }), node("B", null, { sort_order: 1 })];
    const pos = autoLayout(wide);
    expect(pos.get("W")!.y).toBe(0);
    const step = ORG_BOX.height + ORG_BOX.gapY;
    expect(pos.get("w0")!.y).toBe(step);
    expect(pos.get("A")!.y).toBe(3 * step); // 2 ชั้นของ W + 1 ช่องว่าง
    expect(pos.get("A")!.x).toBe(0);
    expect(pos.get("B")!.y).toBe(pos.get("A")!.y);
  });

  it("survives cycles and unknown parents", () => {
    const pos = autoLayout([node("X", "Y"), node("Y", "X"), node("Orphan", "missing"), node("Self", "Self")]);
    expect(pos.size).toBe(4);
    for (const p of pos.values()) expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
  });
});

describe("resolveLayout", () => {
  it("uses saved positions and keeps unsaved children next to a moved parent", () => {
    const nodes = tree();
    const auto = autoLayout(nodes);
    nodes.find((n) => n.department_id === "IT")!.layout_x = 5000;
    nodes.find((n) => n.department_id === "IT")!.layout_y = 3000;
    const pos = resolveLayout(nodes);
    expect(pos.get("IT")).toEqual({ x: 5000, y: 3000 });
    const dx = auto.get("Dev")!.x - auto.get("IT")!.x;
    const dy = auto.get("Dev")!.y - auto.get("IT")!.y;
    expect(pos.get("Dev")).toEqual({ x: 5000 + dx, y: 3000 + dy });
    expect(pos.get("MD")).toEqual(auto.get("MD"));
  });

  it("only one coordinate saved counts as not saved", () => {
    const nodes = tree();
    nodes[3].layout_x = 99;
    expect(resolveLayout(nodes).get("MD")).toEqual(autoLayout(nodes).get("MD"));
  });
});

describe("connectionProblem", () => {
  const nodes = tree();
  it("allows a valid move", () => {
    expect(connectionProblem(nodes, "MD", "Dev")).toBeNull();
  });
  it("blocks self, cycles, company under anything, wrong level, existing link and turned-off parents", () => {
    expect(connectionProblem(nodes, "IT", "IT")).toMatch(/itself/);
    expect(connectionProblem(nodes, "Dev", "DIV")).toMatch(/already inside/);
    expect(connectionProblem(nodes, "IT", "CO")).toMatch(/top|already inside/);
    expect(connectionProblem(nodes, "Dev", "MD")).toMatch(/cannot be inside a Team/);
    expect(connectionProblem(nodes, "IT", "Dev")).toBe("Already connected");
    const off = [...tree(), node("Old", "DIV", { is_active: false })];
    expect(connectionProblem(off, "Old", "MD")).toMatch(/turned off/);
    expect(connectionProblem(nodes, "ghost", "MD")).toBe("Unit not found");
  });
});

describe("set_layout op", () => {
  const state = (): OrgState => ({ nodes: tree(), people: [], projectLinks: {} });

  it("applies positions, clears with null, reports unknown units", () => {
    const { state: s1, issues } = applyOrgOps(state(), [
      { op: "set_layout", positions: [{ department_id: "IT", x: 10, y: 20 }, { department_id: "ghost", x: 1, y: 1 }] },
    ]);
    expect(s1.nodes.find((n) => n.department_id === "IT")).toMatchObject({ layout_x: 10, layout_y: 20 });
    expect(issues.map((i) => i.code)).toEqual(["unknown_node"]);
    const { state: s2 } = applyOrgOps(s1, [{ op: "set_layout", positions: [{ department_id: "IT", x: null, y: 5 }] }]);
    expect(s2.nodes.find((n) => n.department_id === "IT")).toMatchObject({ layout_x: null, layout_y: null });
  });

  it("shows as one summary change, and none when moved back", () => {
    const base = state();
    const { state: moved } = applyOrgOps(base, [{ op: "set_layout", positions: ["IT", "MD", "Dev"].map((id) => ({ department_id: id, x: 1, y: 2 })) }]);
    expect(diffOrgStates(base, moved)).toEqual([expect.objectContaining({ kind: "layout_changed", after: "3 units moved" })]);
    const { state: back } = applyOrgOps(moved, [{ op: "set_layout", positions: ["IT", "MD", "Dev"].map((id) => ({ department_id: id, x: null, y: null })) }]);
    expect(diffOrgStates(base, back)).toEqual([]);
  });

  it("never counts as stale", () => {
    expect(staleOrgOps(state(), [{ op: "set_layout", positions: [{ department_id: "IT", x: 1, y: 1 }] }])).toEqual([]);
  });

  it("validates coordinates", () => {
    const ok = (positions: unknown) => orgChangeSetPayload.safeParse({ reason: "move boxes", ops: [{ op: "set_layout", positions }] }).success;
    expect(ok([{ department_id: "IT", x: 10.5, y: -20 }])).toBe(true);
    expect(ok([{ department_id: "IT", x: null, y: null }])).toBe(true);
    expect(ok([])).toBe(false);
    expect(ok([{ department_id: "IT", x: 1e9, y: 0 }])).toBe(false);
    expect(ok([{ department_id: "IT", x: "1", y: 0 }])).toBe(false);
    expect(ok([{ department_id: "", x: 1, y: 0 }])).toBe(false);
  });
});
