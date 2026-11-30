import { describe, expect, it } from "vitest";
import { headsOfProject, projectsForRecipient, type RecipientProject, type RecipientUser } from "@/lib/issueRecipients";

const users: RecipientUser[] = [
  { id: "ceo", deptCode: "mg", viewScope: "GLOBAL", projectEditScope: "GLOBAL" },
  { id: "as-head", deptCode: "as", viewScope: "DEPT", projectEditScope: "DEPT" },
  { id: "it-head", deptCode: "it", viewScope: "DEPT", projectEditScope: "DEPT" },
  { id: "it-viewer", deptCode: "it", viewScope: "DEPT", projectEditScope: "OWNED" },
  { id: "pm", deptCode: "it", viewScope: "OWNED", projectEditScope: "OWNED" },
];
const projects: RecipientProject[] = [
  { id: "p-as", managerIds: ["pm"], deptCodes: ["AS"] },
  { id: "p-it", managerIds: [], deptCodes: ["IT"] },
];

describe("issue recipients", () => {
  it("executives (GLOBAL view) get every project", () => {
    expect(projectsForRecipient(users[0], projects)).toBeNull();
  });

  it("department heads get their department's projects; responsible people get theirs", () => {
    expect([...projectsForRecipient(users[1], projects)!]).toEqual(["p-as"]);
    expect([...projectsForRecipient(users[2], projects)!]).toEqual(["p-it"]);
    expect([...projectsForRecipient(users[4], projects)!]).toEqual(["p-as"]);
  });

  it("a DEPT viewer who cannot edit projects is not a head", () => {
    expect(projectsForRecipient(users[3], projects)!.size).toBe(0);
  });

  it("heads of a project = responsible people + department heads (not executives)", () => {
    expect(headsOfProject(projects[0], users).sort()).toEqual(["as-head", "pm"]);
  });
});
