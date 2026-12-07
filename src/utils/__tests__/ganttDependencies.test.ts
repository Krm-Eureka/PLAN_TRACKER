import { describe, expect, it } from "vitest";
import type { Task } from "gantt-task-react";
import { withDependencyLinks, type DependencyInfo } from "@/utils/ganttDependencies";
import type { TaskDependencyDto } from "@/constants/taskDependencies";

const bar = (id: string, name: string): Task => ({
  id, name, type: "task", start: new Date(2026, 0, 1), end: new Date(2026, 0, 3), progress: 0,
});
const dep = (p: string, s: string, extra: Partial<TaskDependencyDto> = {}): TaskDependencyDto => ({
  id: `${p}-${s}`, predecessor_id: p, successor_id: s, type: "FS", lag_days: 0, updated_at: "2026-01-01T00:00:00.000Z", ...extra,
});

describe("withDependencyLinks", () => {
  it("returns the same list when there are no links", () => {
    const items = [bar("a", "A")];
    expect(withDependencyLinks(items, [], [], true)).toBe(items);
  });

  it("adds arrows only for predecessors that are on screen", () => {
    const out = withDependencyLinks([bar("a", "A"), bar("b", "B")], [dep("a", "b"), dep("x", "b", { type: "SS", lag_days: 2 })], [], true);
    const b = out[1] as Task & DependencyInfo;
    expect(b.dependencies).toEqual(["a"]);
    expect(b.waitsOn).toEqual([
      { name: "A", type: "FS", lag_days: 0 },
      { name: "(task on another page)", type: "SS", lag_days: 2 },
    ]);
    expect(b.conflict).toBeNull();
    expect(out[0]).toEqual(bar("a", "A"));
  });

  it("hides arrows when the toggle is off but keeps tooltip info", () => {
    const out = withDependencyLinks([bar("a", "A"), bar("b", "B")], [dep("a", "b")], [], false);
    const b = out[1] as Task & DependencyInfo;
    expect(b.dependencies).toBeUndefined();
    expect(b.waitsOn).toHaveLength(1);
  });

  it("colours conflicting tasks and exposes the earliest start", () => {
    const out = withDependencyLinks(
      [bar("a", "A"), bar("b", "B")],
      [dep("a", "b")],
      [{ dependency_id: "a-b", successor_id: "b", earliest_start: "2026-01-04", actual_start: "2026-01-02" }],
      true,
    );
    const b = out[1] as Task & DependencyInfo;
    expect(b.conflict).toEqual({ earliest_start: "2026-01-04" });
    expect(b.styles?.backgroundColor).toBe("#fecdd3");
  });
});
