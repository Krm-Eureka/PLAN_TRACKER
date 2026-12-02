import { describe, expect, it } from "vitest";
import { digestScope, digestTestEmails, headsOfProject, isDepartmentManager, notifiableUsers, projectsForRecipient, type RecipientProject, type RecipientUser } from "@/lib/issueRecipients";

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

describe("digestScope (19:00 summary)", () => {
  const projects = [
    { id: "p1", managerIds: [], deptCodes: ["pc"], memberDeptCodes: ["as"] },
    { id: "p2", managerIds: [], deptCodes: ["pc"], memberDeptCodes: [] },
  ];
  const base = { viewScope: "DEPT", projectEditScope: "NONE" };
  it("department managers get only projects their department owns (same as the web), not ones members merely work on", () => {
    const mgr = { ...base, id: "m", deptCode: "as", roleName: "manager", email: "m@x" };
    expect([...(digestScope(mgr, projects, []) || [])]).toEqual([]);
    const pcMgr = { ...mgr, deptCode: "pc" };
    expect([...(digestScope(pcMgr, projects, []) || [])].sort()).toEqual(["p1", "p2"]);
  });
  it("test recipients get everything; other people nothing", () => {
    expect(digestScope({ ...base, id: "t", deptCode: "it", roleName: "member", email: "W@x" }, projects, ["w@x"])).toBeNull();
    expect(digestScope({ ...base, id: "u", deptCode: "as", roleName: "member", email: "u@x" }, projects, [])!.size).toBe(0);
  });
});

describe("digestScope trial mode", () => {
  it("only test recipients get the digest while testOnly is on", () => {
    const projects = [{ id: "p1", managerIds: [], deptCodes: ["as"] }];
    const mgr = { id: "m", deptCode: "as", viewScope: "DEPT", projectEditScope: "NONE", roleName: "manager", email: "m@x" };
    expect(digestScope(mgr, projects, ["w@x"], true)!.size).toBe(0);
    expect(digestScope({ ...mgr, email: "w@x" }, projects, ["w@x"], true)).toBeNull();
  });
});

describe("notifiableUsers (offboarding / LINE suspension)", () => {
  const line = (suspended: boolean) => ({ line_user_id: "L", suspended_at: suspended ? new Date() : null });
  const rows = [
    { id: "a", role_system: "member", line_account: line(false) },
    { id: "b", role_system: "pending", line_account: line(false) },
    { id: "c", role_system: "manager", line_account: line(true) },
    { id: "", role_system: "member", line_account: null },
  ];

  it("drops pending accounts and accounts without an id", () => {
    expect(notifiableUsers(rows).map((u) => u.id)).toEqual(["a", "c"]);
  });

  it("keeps a suspended user for email but removes their LINE target", () => {
    const c = notifiableUsers(rows).find((u) => u.id === "c")!;
    expect(c.line_account).toBeNull();
    expect(notifiableUsers(rows).find((u) => u.id === "a")!.line_account?.line_user_id).toBe("L");
  });
});

describe("isDepartmentManager (who gets a department's 19:00 digest)", () => {
  const u = (roleName: string, viewScope: string, projectEditScope = "NONE") => ({ id: "x", deptCode: "it", viewScope, projectEditScope, roleName });

  it("an exact 'manager' role or a department head with department view", () => {
    expect(isDepartmentManager(u("manager", "DEPT"))).toBe(true);
    expect(isDepartmentManager(u(" Manager ", "DEPT"))).toBe(true);
    expect(isDepartmentManager(u("Dept Head", "DEPT", "DEPT"))).toBe(true);
  });

  it("not roles that merely contain the word, and never wider than web visibility", () => {
    expect(isDepartmentManager(u("Project Manager", "OWNED", "OWNED"))).toBe(false);
    expect(isDepartmentManager(u("Non-manager", "DEPT"))).toBe(false);
    expect(isDepartmentManager(u("manager", "OWNED"))).toBe(false);
  });
});

describe("digestTestEmails", () => {
  it("has no built-in recipient when DIGEST_TEST_EMAILS is not set", () => {
    const prev = process.env.DIGEST_TEST_EMAILS;
    delete process.env.DIGEST_TEST_EMAILS;
    expect(digestTestEmails()).toEqual([]);
    process.env.DIGEST_TEST_EMAILS = " A@co.th , b@co.th ";
    expect(digestTestEmails()).toEqual(["a@co.th", "b@co.th"]);
    if (prev === undefined) delete process.env.DIGEST_TEST_EMAILS;
    else process.env.DIGEST_TEST_EMAILS = prev;
  });
});
