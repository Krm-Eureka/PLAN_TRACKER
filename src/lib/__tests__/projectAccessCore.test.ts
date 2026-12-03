import { describe, expect, it } from "vitest";
import { computeProjectAccess, departmentScopeCodes } from "@/lib/projectAccessCore";

// ต้นไม้: CO → ENG → (MECH → MECH-A), SALES
const tree = [
  { id: "id-co", department_id: "CO", parent_department_id: null },
  { id: "id-eng", department_id: "ENG", parent_department_id: "CO" },
  { id: "id-mech", department_id: "MECH", parent_department_id: "ENG" },
  { id: "id-mech-a", department_id: "MECH-A", parent_department_id: "MECH" },
  { id: "id-sales", department_id: "SALES", parent_department_id: "CO" },
];

describe("departmentScopeCodes", () => {
  it("includes the department and every level below it, as codes and ids", () => {
    expect([...departmentScopeCodes("ENG", tree)].sort()).toEqual(["eng", "id-eng", "id-mech", "id-mech-a", "mech", "mech-a"]);
  });
  it("a leaf team only covers itself", () => {
    expect([...departmentScopeCodes("mech-a", tree)].sort()).toEqual(["id-mech-a", "mech-a"]);
  });
  it("accepts a Department.id instead of the code", () => {
    expect(departmentScopeCodes("id-mech", tree).has("mech-a")).toBe(true);
  });
  it("unknown or empty department", () => {
    expect([...departmentScopeCodes("OTHER", tree)]).toEqual(["other"]);
    expect(departmentScopeCodes("", tree).size).toBe(0);
  });
  it("survives a cycle in bad data", () => {
    const loop = [
      { department_id: "A", parent_department_id: "B" },
      { department_id: "B", parent_department_id: "A" },
    ];
    expect([...departmentScopeCodes("A", loop)].sort()).toEqual(["a", "b"]);
  });
});

describe("computeProjectAccess with a department scope", () => {
  const base = {
    userId: "me",
    myDeptCode: "eng",
    scope: "DEPT" as const,
    assignedProjectIds: new Set<string>(),
    userDeptById: new Map<string, string>(),
    projects: [
      { id: "p-eng", departmentCodes: ["ENG"], managerIds: [] },
      { id: "p-mech-a", departmentCodes: ["MECH-A"], managerIds: [] },
      { id: "p-sales", departmentCodes: ["SALES"], managerIds: [] },
    ],
  };
  it("without a scope only the own department counts (old behaviour)", () => {
    const a = computeProjectAccess(base);
    expect(a.all ? "ALL" : [...a.ids]).toEqual(["p-eng"]);
  });
  it("with the scope, sub-team projects are included", () => {
    const a = computeProjectAccess({ ...base, deptScope: departmentScopeCodes("ENG", tree) });
    expect(a.all ? "ALL" : [...a.ids].sort()).toEqual(["p-eng", "p-mech-a"]);
  });
});
