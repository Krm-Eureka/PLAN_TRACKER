import { beforeEach, describe, expect, it, vi } from "vitest";

const tasks: Record<string, { id: string; project_id: string; parent_task_id: string | null }> = {
  root: { id: "root", project_id: "p1", parent_task_id: null },
  child: { id: "child", project_id: "p1", parent_task_id: "root" },
  grandchild: { id: "grandchild", project_id: "p1", parent_task_id: "child" },
  other: { id: "other", project_id: "p2", parent_task_id: null },
};
vi.mock("@/lib/prisma", () => ({
  prisma: {
    task: { findUnique: vi.fn(async ({ where }: { where: { id: string } }) => tasks[where.id] ?? null) },
    user: {
      findMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
        [
          { id: "u1", name_en: "Ann", name_th: "", email: "ann@co.th" },
          { id: "u2", name_en: "", name_th: "บี", email: "b@co.th" },
        ].filter((u) => where.id.in.includes(u.id))
      ),
    },
  },
}));

import { parseAssigneeInput, resolveAssignees, validateParentTask } from "@/lib/taskAssignees";

beforeEach(() => vi.clearAllMocks());

describe("assignee parsing", () => {
  it("accepts the CSV string zod produces as well as arrays", () => {
    expect(parseAssigneeInput("u1,u2")).toEqual(["u1", "u2"]);
    expect(parseAssigneeInput(["u1", "u2, u1"])).toEqual(["u1", "u2"]);
    expect(parseAssigneeInput("")).toEqual([]);
    expect(parseAssigneeInput(undefined)).toEqual([]);
  });

  it("keeps order, drops unknown ids and builds names", async () => {
    expect(await resolveAssignees("u2, ghost, u1")).toEqual({
      ids: ["u2", "u1"],
      idString: "u2, u1",
      nameString: "บี, Ann",
      emailString: "b@co.th, ann@co.th",
    });
  });
});

describe("validateParentTask", () => {
  const keys = ["p1", "26M001"];
  it("allows no parent or a parent in the same project", async () => {
    expect(await validateParentTask({ taskId: "grandchild", projectKeys: keys, parentId: null })).toBeNull();
    expect(await validateParentTask({ taskId: "grandchild", projectKeys: keys, parentId: "root" })).toBeNull();
  });
  it("rejects itself, another project, missing tasks and cycles", async () => {
    expect(await validateParentTask({ taskId: "child", projectKeys: keys, parentId: "child" })).toMatch(/own parent/);
    expect(await validateParentTask({ taskId: "child", projectKeys: keys, parentId: "other" })).toMatch(/same project/);
    expect(await validateParentTask({ taskId: "child", projectKeys: keys, parentId: "nope" })).toMatch(/same project/);
    expect(await validateParentTask({ taskId: "root", projectKeys: keys, parentId: "grandchild" })).toMatch(/sub-task/);
  });
});
