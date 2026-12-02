import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TaskData } from "@/interfaces";
import {
  buildDashboardTaskStats,
  countTaskStatusBreakdown,
  countUserWorkload,
  parseAssigneeIds,
  scopeTasksToDepartment,
  selectOverdueTasks,
  summarizeTasksByProject,
  workloadKey,
} from "@/utils/dashboardStats";

let seq = 0;
function task(partial: Partial<TaskData> = {}): TaskData {
  seq++;
  return { id: `t${seq}`, project_id: "p1", task_name: `Task ${seq}`, status: "To Do", ...partial };
}

function many(n: number, partial: Partial<TaskData>): TaskData[] {
  return Array.from({ length: n }, () => task(partial));
}

// เวลาอ้างอิงคงที่ เพื่อให้กฎ overdue (เลย 09:00 วันถัดจาก due) ทดสอบได้แน่นอน
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-02T12:00:00+07:00"));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("parseAssigneeIds", () => {
  it("splits comma-separated ids and drops blanks", () => {
    expect(parseAssigneeIds(" u1, u2 ,,u3 ")).toEqual(["u1", "u2", "u3"]);
  });
  it("returns [] for empty or non-string input", () => {
    expect(parseAssigneeIds("")).toEqual([]);
    expect(parseAssigneeIds(undefined)).toEqual([]);
    expect(parseAssigneeIds(42)).toEqual([]);
  });
});

describe("regression: counts use every task, not the newest 100", () => {
  // จำลองข้อมูลจริงตอนพบบั๊ก: 144 task (Done 90, In Progress 41, To Do 12, Cancel 1)
  const tasks = [
    ...many(90, { status: "Done" }),
    ...many(41, { status: "In Progress" }),
    ...many(12, { status: "To Do" }),
    ...many(1, { status: "Cancel" }),
  ];

  it("status breakdown covers all 143 non-cancelled tasks", () => {
    expect(countTaskStatusBreakdown(tasks)).toEqual({
      total: 143, done: 90, inProgress: 41, review: 0, todo: 12, hold: 0, overdue: 0,
    });
  });

  it("stat cards count 90 completed and 41 in progress", () => {
    const stats = buildDashboardTaskStats(tasks, []);
    expect(stats.cards).toEqual({ inProgressTasks: 41, completedTasks: 90, overdueTasks: 0 });
  });

  it("per-project summary counts all tasks except Cancel", () => {
    expect(summarizeTasksByProject(tasks).p1).toMatchObject({ total: 143, completed: 90 });
  });
});

describe("countTaskStatusBreakdown", () => {
  it("keeps the priority order Done > Hold > Overdue > Review > In Progress > To Do", () => {
    const tasks = [
      task({ status: "Done", due_date: "2026-01-01" }),
      task({ status: "On Hold", due_date: "2026-01-01" }),
      task({ status: "In Progress", due_date: "2026-11-01" }),
      task({ status: "Review" }),
      task({ status: "In Progress", due_date: "2026-12-31" }),
      task({ status: "" }),
      task({ status: "Cancelled", due_date: "2026-01-01" }),
    ];
    expect(countTaskStatusBreakdown(tasks)).toEqual({
      total: 6, done: 1, hold: 1, overdue: 1, review: 1, inProgress: 1, todo: 1,
    });
  });

  // เวลาอ้างอิงระบุเป็นเวลาไทยตรง ๆ (+07:00) → ผลเหมือนกันไม่ว่าเครื่องรันอยู่ timezone ไหน (CI = UTC)
  it("a task due yesterday becomes overdue at 09:00 Bangkok time today", () => {
    const tasks = [task({ status: "In Progress", due_date: "2026-12-01" })];
    expect(countTaskStatusBreakdown(tasks, new Date("2026-12-02T08:59:00+07:00")).overdue).toBe(0);
    expect(countTaskStatusBreakdown(tasks, new Date("2026-12-02T09:01:00+07:00")).overdue).toBe(1);
  });

  it("uses the pinned system time when no 'now' is passed", () => {
    vi.setSystemTime(new Date("2026-12-02T08:00:00+07:00"));
    expect(countTaskStatusBreakdown([task({ status: "In Progress", due_date: "2026-12-01" })]).overdue).toBe(0);
    vi.setSystemTime(new Date("2026-12-02T09:30:00+07:00"));
    expect(countTaskStatusBreakdown([task({ status: "In Progress", due_date: "2026-12-01" })]).overdue).toBe(1);
  });
});

describe("summarizeTasksByProject", () => {
  it("groups by project, skips Cancel and tasks without a project", () => {
    const summary = summarizeTasksByProject([
      task({ project_id: "a", status: "Done" }),
      task({ project_id: "a", status: "In Progress", percent_complete: "50" }),
      task({ project_id: "a", status: "Cancel" }),
      task({ project_id: "b", status: "To Do" }),
      task({ project_id: "", status: "Done" }),
    ]);
    expect(summary).toEqual({
      a: { total: 2, completed: 1, progress: 75 },
      b: { total: 1, completed: 0, progress: 0 },
    });
  });
});

describe("countUserWorkload", () => {
  const users = [
    { id: "u1", email: "u1@example.com", emp_id: "E1" },
    { id: "u2", email: "u2@example.com", emp_id: "E2" },
  ];

  it("counts only non-exempt tasks (Done, Cancel, On Hold, Wait are excluded)", () => {
    const tasks = [
      task({ assignee_id: "u1", status: "In Progress", project_id: "a" }),
      task({ assignee_id: "u1,u2", status: "To Do", project_id: "b" }),
      task({ assignee_id: "u1", status: "Done", project_id: "c" }),
      task({ assignee_id: "u1", status: "Cancelled", project_id: "c" }),
      task({ assignee_id: "u1", status: "On Hold", project_id: "c" }),
      task({ assignee_id: "u1", status: "Waiting", project_id: "c" }),
    ];
    const load = countUserWorkload(tasks, users);
    expect(load.u1).toEqual({ activeTasks: 2, activeProjects: 2 });
    expect(load.u2).toEqual({ activeTasks: 1, activeProjects: 1 });
  });

  it("matches assignees by id, email or emp_id without double counting", () => {
    const tasks = [
      task({ assignee_id: "u1@example.com", status: "In Progress" }),
      task({ assignee_id: "E1", status: "In Progress" }),
      task({ assignee_id: "u1, E1", status: "In Progress" }),
    ];
    expect(countUserWorkload(tasks, users).u1.activeTasks).toBe(3);
  });

  it("keys by id, falling back to email then emp_id", () => {
    expect(workloadKey({ id: "x", email: "e" })).toBe("x");
    expect(workloadKey({ email: "e", emp_id: "E" })).toBe("e");
    expect(workloadKey({ emp_id: "E" })).toBe("E");
  });
});

describe("scopeTasksToDepartment", () => {
  const scope = {
    knownUserIds: new Set(["u1", "u2"]),
    deptUserIds: new Set(["u1"]),
    deptProjectIds: new Set(["deptProj"]),
  };

  it("keeps tasks with at least one department assignee", () => {
    const kept = scopeTasksToDepartment([
      task({ id: "mine", assignee_id: "u1" }),
      task({ id: "shared", assignee_id: "u2,u1" }),
      task({ id: "other", assignee_id: "u2", project_id: "deptProj" }),
    ], scope);
    expect(kept.map(t => t.id)).toEqual(["mine", "shared"]);
  });

  it("falls back to the project's department when no known assignee", () => {
    const kept = scopeTasksToDepartment([
      task({ id: "unassigned-dept", project_id: "deptProj" }),
      task({ id: "unknown-user-dept", assignee_id: "ghost", project_id: "deptProj" }),
      task({ id: "unassigned-other", project_id: "otherProj" }),
    ], scope);
    expect(kept.map(t => t.id)).toEqual(["unassigned-dept", "unknown-user-dept"]);
  });
});

describe("selectOverdueTasks", () => {
  it("returns non-exempt tasks whose due date is before today", () => {
    const now = new Date("2026-12-02T12:00:00+07:00");
    const overdue = selectOverdueTasks([
      task({ id: "late", status: "In Progress", due_date: "2026-12-01" }),
      task({ id: "today", status: "In Progress", due_date: "2026-12-02" }),
      task({ id: "done", status: "Done", due_date: "2026-11-01" }),
      task({ id: "hold", status: "On Hold", due_date: "2026-11-01" }),
      task({ id: "nodate", status: "To Do" }),
    ], now);
    expect(overdue.map(t => t.id)).toEqual(["late"]);
  });

  it("uses the Bangkok calendar day, even just after midnight Bangkok (still the previous day in UTC)", () => {
    // 00:30 น. วันที่ 3 เวลาไทย = 17:30 UTC วันที่ 2 → task ที่ due วันที่ 2 ต้องนับว่าเลยกำหนดแล้ว
    const now = new Date("2026-12-03T00:30:00+07:00");
    const overdue = selectOverdueTasks([task({ id: "due-2nd", status: "To Do", due_date: "2026-12-02" })], now);
    expect(overdue.map(t => t.id)).toEqual(["due-2nd"]);
  });
});
