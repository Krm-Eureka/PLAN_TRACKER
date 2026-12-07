import { describe, expect, it } from "vitest";
import { cascadeDates, dependencyProblem, earliestStart, findConflicts, type DepEdge, type DepTask } from "@/utils/taskDependencies";

const task = (id: string, start: string | null, due: string | null, over: Partial<DepTask> = {}): DepTask => ({
  id,
  task_name: id.toUpperCase(),
  start_date: start,
  due_date: due,
  parent_task_id: null,
  finished: false,
  ...over,
});
const dep = (id: string, p: string, s: string, over: Partial<DepEdge> = {}): DepEdge => ({ id, predecessor_id: p, successor_id: s, type: "FS", lag_days: 0, ...over });

describe("earliestStart", () => {
  it("FS = day after the predecessor's due date + lag", () => {
    expect(earliestStart({ type: "FS", lag_days: 0 }, { start_date: "2027-01-01", due_date: "2027-01-05" })).toBe("2027-01-06");
    expect(earliestStart({ type: "FS", lag_days: 2 }, { start_date: "2027-01-01", due_date: "2027-01-05" })).toBe("2027-01-08");
    expect(earliestStart({ type: "FS", lag_days: -3 }, { start_date: "2027-01-01", due_date: "2027-01-05" })).toBe("2027-01-03");
  });
  it("SS = predecessor's start + lag; crosses month and leap day", () => {
    expect(earliestStart({ type: "SS", lag_days: 0 }, { start_date: "2028-02-28", due_date: "2028-03-10" })).toBe("2028-02-28");
    expect(earliestStart({ type: "SS", lag_days: 1 }, { start_date: "2028-02-28", due_date: "2028-03-10" })).toBe("2028-02-29");
    expect(earliestStart({ type: "FS", lag_days: 0 }, { start_date: "2026-12-01", due_date: "2026-12-31" })).toBe("2027-01-01");
  });
  it("no dates → empty", () => {
    expect(earliestStart({ type: "FS", lag_days: 0 }, { start_date: null, due_date: null })).toBe("");
  });
});

describe("dependencyProblem", () => {
  const tasks = [task("a", "2027-01-01", "2027-01-02"), task("b", null, null), task("c", "2027-01-01", "2027-01-02"), task("p", null, null), task("k", null, null, { parent_task_id: "p" })];
  const deps = [dep("d1", "a", "b"), dep("d2", "b", "c")];
  it("self, missing, duplicate, cycle, parent/subtask", () => {
    expect(dependencyProblem(tasks, deps, "a", "a")?.code).toBe("self");
    expect(dependencyProblem(tasks, deps, "a", "zz")?.code).toBe("missing_task");
    expect(dependencyProblem(tasks, deps, "a", "b")?.code).toBe("duplicate");
    expect(dependencyProblem(tasks, deps, "c", "a")?.code).toBe("cycle");
    expect(dependencyProblem(tasks, deps, "p", "k")?.code).toBe("parent_child");
    expect(dependencyProblem(tasks, deps, "k", "p")?.code).toBe("parent_child");
  });
  it("allows a valid link, and editing an existing one is not a duplicate", () => {
    expect(dependencyProblem(tasks, deps, "a", "c")).toBeNull();
    expect(dependencyProblem(tasks, deps, "a", "b", "d1")).toBeNull();
  });
});

describe("findConflicts", () => {
  it("flags a successor that starts too early; skips undated and finished successors", () => {
    const tasks = [
      task("a", "2027-01-01", "2027-01-10"),
      task("b", "2027-01-05", "2027-01-12"),
      task("c", null, null),
      task("d", "2027-01-02", "2027-01-03", { finished: true }),
      task("e", "2027-01-11", "2027-01-12"),
    ];
    const out = findConflicts(tasks, [dep("1", "a", "b"), dep("2", "a", "c"), dep("3", "a", "d"), dep("4", "a", "e")]);
    expect(out).toEqual([{ dependency_id: "1", successor_id: "b", earliest_start: "2027-01-11", actual_start: "2027-01-05" }]);
  });
});

describe("cascadeDates", () => {
  it("pushes a chain forward keeping durations; leaves the changed task out", () => {
    const tasks = [task("a", "2027-01-01", "2027-01-05"), task("b", "2027-01-06", "2027-01-08"), task("c", "2027-01-09", "2027-01-09")];
    const r = cascadeDates(tasks, [dep("1", "a", "b"), dep("2", "b", "c")], "a", { start_date: "2027-01-03", due_date: "2027-01-07" });
    expect(r.moves).toEqual([
      { task_id: "b", task_name: "B", from_start: "2027-01-06", from_due: "2027-01-08", to_start: "2027-01-08", to_due: "2027-01-10" },
      { task_id: "c", task_name: "C", from_start: "2027-01-09", from_due: "2027-01-09", to_start: "2027-01-11", to_due: "2027-01-11" },
    ]);
  });

  it("only moves the tasks the user picked; later tasks follow the unpicked task's old dates", () => {
    const tasks = [task("a", "2027-01-01", "2027-01-05"), task("b", "2027-01-06", "2027-01-08"), task("c", "2027-01-09", "2027-01-09")];
    const deps = [dep("1", "a", "b"), dep("2", "b", "c")];
    const next = { start_date: "2027-01-03", due_date: "2027-01-07" };
    expect(cascadeDates(tasks, deps, "a", next, undefined, new Set()).moves).toEqual([]);
    expect(cascadeDates(tasks, deps, "a", next, undefined, new Set(["c"])).moves).toEqual([]);
    expect(cascadeDates(tasks, deps, "a", next, undefined, new Set(["b"])).moves.map((m) => m.task_id)).toEqual(["b"]);
  });

  it("never pulls tasks earlier", () => {
    const tasks = [task("a", "2027-01-01", "2027-01-05"), task("b", "2027-01-10", "2027-01-12")];
    expect(cascadeDates(tasks, [dep("1", "a", "b")], "a", { start_date: "2027-01-01", due_date: "2027-01-02" }).moves).toEqual([]);
  });

  it("diamond: a task waiting on two paths uses the later one", () => {
    const tasks = [task("a", "2027-01-01", "2027-01-02"), task("b", "2027-01-03", "2027-01-10"), task("c", "2027-01-03", "2027-01-04"), task("d", "2027-01-11", "2027-01-11")];
    const deps = [dep("1", "a", "b"), dep("2", "a", "c"), dep("3", "b", "d"), dep("4", "c", "d", { lag_days: 1 })];
    const r = cascadeDates(tasks, deps, "a", { start_date: "2027-01-01", due_date: "2027-01-04" });
    const to = Object.fromEntries(r.moves.map((m) => [m.task_id, m.to_start]));
    expect(to).toEqual({ b: "2027-01-05", c: "2027-01-05", d: "2027-01-13" });
  });

  it("finished tasks are not moved and are reported; tasks after them still follow their own dates", () => {
    const tasks = [task("a", "2027-01-01", "2027-01-02"), task("b", "2027-01-03", "2027-01-04", { finished: true }), task("c", "2027-01-05", "2027-01-05")];
    const r = cascadeDates(tasks, [dep("1", "a", "b"), dep("2", "b", "c")], "a", { start_date: "2027-01-01", due_date: "2027-01-06" });
    expect(r.blocked_finished).toEqual([{ task_id: "b", task_name: "B" }]);
    expect(r.moves).toEqual([]);
  });

  it("skips undated tasks and respects SS / negative lag", () => {
    const tasks = [task("a", "2027-01-01", "2027-01-10"), task("b", null, null), task("c", "2027-01-01", "2027-01-02")];
    const r = cascadeDates(tasks, [dep("1", "a", "b"), dep("2", "a", "c", { type: "SS", lag_days: -1 })], "a", { start_date: "2027-01-05", due_date: "2027-01-14" });
    expect(r.moves).toEqual([{ task_id: "c", task_name: "C", from_start: "2027-01-01", from_due: "2027-01-02", to_start: "2027-01-04", to_due: "2027-01-05" }]);
  });

  it("stops at the move limit", () => {
    const tasks = [task("a", "2027-01-01", "2027-01-01"), ...["b", "c", "d"].map((id) => task(id, "2027-01-02", "2027-01-02"))];
    const deps = [dep("1", "a", "b"), dep("2", "b", "c"), dep("3", "c", "d")];
    const r = cascadeDates(tasks, deps, "a", { start_date: "2027-01-05", due_date: "2027-01-05" }, 2);
    expect(r.moves.map((m) => m.task_id)).toEqual(["b", "c"]);
    expect(r.truncated).toBe(true);
  });
});
