import { describe, expect, it, vi } from "vitest";
import type { Task } from "gantt-task-react";

vi.mock("next/cache", () => ({ revalidateTag: vi.fn() }));

import { revalidateTag } from "next/cache";
import { buildNearOverdueNotifications, nearOverdueProjectKeys } from "@/utils/nearOverdue";
import { excelTaskRows } from "@/utils/export";
import { pageParam } from "@/lib/paging";
import { invalidateDataCache } from "@/lib/dataCache";

const NOW = new Date("2026-12-07T01:40:00Z");

describe("near-overdue notifications", () => {
  const projects = [
    { id: "019a-p1", project_code: "26M030", project_name: "Robot cell" },
    { id: "019a-p2", project_code: "26S001", project_name: "Retrofit" },
  ];

  it("groups by the task's project (id or legacy code) and links to the project id", () => {
    const out = buildNearOverdueNotifications(
      [
        { id: "t1", project_id: "019a-p1", task_name: "Wiring", task_order: "1" },
        { id: "t2", project_id: "26M030", task_name: "Test" },
        { id: "t3", project_id: "019a-p2", task_name: "Paint" },
      ],
      projects,
      NOW
    );
    expect(out).toHaveLength(2);
    const p1 = out.find((n) => n.id === "near-overdue-019a-p1")!;
    expect(p1.task_ids).toEqual(["t1", "t2"]);
    expect(p1.link).toBe("/projects/019a-p1");
    expect(p1.title).toBe("Tasks due soon: 26M030 Robot cell");
    expect(p1.message).toBe("2 task(s) due within 30 minutes: 1. Wiring, Test");
    expect(p1.created_at).toBe(NOW.toISOString());
  });

  it("encodes the project id in the link", () => {
    const [n] = buildNearOverdueNotifications(
      [{ id: "t1", project_id: "a/b?c", task_name: "x" }],
      [{ id: "a/b?c", project_code: null, project_name: "Odd" }],
      NOW
    );
    expect(n.link).toBe("/projects/a%2Fb%3Fc");
  });

  it("tasks of unknown projects never get a broken project link", () => {
    const out = buildNearOverdueNotifications(
      [
        { id: "t1", project_id: "gone", task_name: "x" },
        { id: "t2", project_id: null, task_name: "y" },
      ],
      projects,
      NOW
    );
    expect(out.map((n) => [n.title, n.link])).toEqual([
      ["Tasks due soon: Unknown Project", "/tasks"],
      ["Tasks due soon: No Project", "/tasks"],
    ]);
  });

  it("collects the distinct project keys to look up", () => {
    expect(nearOverdueProjectKeys([
      { id: "1", project_id: "a", task_name: "" },
      { id: "2", project_id: "a", task_name: "" },
      { id: "3", project_id: null, task_name: "" },
      { id: "4", project_id: "26M030", task_name: "" },
    ])).toEqual(["a", "26M030"]);
  });
});

describe("excelTaskRows (formula injection)", () => {
  const task = (over: Record<string, unknown>) =>
    ({ id: "t1", name: "1. Wiring", start: new Date(), end: new Date(), progress: 0, type: "task", realProgress: 40, ...over }) as unknown as Task;

  it("prefixes cells that would start a formula", () => {
    const [row] = excelTaskRows([task({ name: "=HYPERLINK(\"http://evil\")", assignee: "@admin", originalStatus: "-1+1" })]);
    expect(row["Task Name"]).toBe("'=HYPERLINK(\"http://evil\")");
    expect(row["Assignee"]).toBe("'@admin");
    expect(row["Status"]).toBe("'-1+1");
  });

  it("keeps normal values and drops padding rows", () => {
    const rows = excelTaskRows([task({ assignee: "Alice", originalStatus: "Done" }), task({ id: "dummy-padding-1" })]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ "Task Name": "Wiring", Assignee: "Alice", Status: "Done", "Progress (%)": "40%" });
  });
});

describe("pageParam", () => {
  it.each([
    [undefined, 1],
    ["", 1],
    ["0", 1],
    ["-3", 1],
    ["abc", 1],
    ["2", 2],
    [["4", "5"], 4],
  ])("%j → %d", (v, expected) => {
    expect(pageParam(v)).toBe(expected);
  });
});

describe("invalidateDataCache", () => {
  it("expires each tag once, immediately", () => {
    invalidateDataCache("tasks", "projects", "tasks");
    expect(vi.mocked(revalidateTag).mock.calls).toEqual([
      ["tasks", { expire: 0 }],
      ["projects", { expire: 0 }],
    ]);
  });

  it("never throws outside a Next request", () => {
    vi.mocked(revalidateTag).mockImplementation(() => {
      throw new Error("static generation store missing");
    });
    expect(() => invalidateDataCache("users")).not.toThrow();
  });
});
