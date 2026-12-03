import { describe, expect, it } from "vitest";
import type { Task } from "gantt-task-react";
import type { TaskData } from "@/interfaces";
import { BASELINE_ROW_SUFFIX, isBaselineRowId, withBaselineRows } from "@/utils/ganttBaseline";

const bar = (id: string, project?: string): Task => ({
  id,
  name: id,
  type: "task",
  start: new Date(2026, 0, 1),
  end: new Date(2026, 0, 5),
  progress: 0,
  project,
});
const data = (id: string, over: Partial<TaskData> = {}): TaskData => ({ id, project_id: "p1", task_name: id, status: "To Do", start_date: "2026-01-02", due_date: "2026-01-08", ...over });

describe("withBaselineRows", () => {
  it("adds a disabled ghost row after each baselined task, keeping the parent link", () => {
    const map = new Map<string, TaskData>([
      ["a", data("a", { baseline_start_date: "2026-01-01", baseline_due_date: "2026-01-05" })],
      ["b", data("b")],
    ]);
    const rows = withBaselineRows([bar("a", "parent"), bar("b"), bar("dummy-padding-task")], map);
    expect(rows.map((r) => r.id)).toEqual(["a", `a${BASELINE_ROW_SUFFIX}`, "b", "dummy-padding-task"]);
    const ghost = rows[1] as Task & { variance: { state: string; finishDays: number } };
    expect(ghost).toMatchObject({ isDisabled: true, project: "parent", name: "Baseline" });
    expect(ghost.start.getDate()).toBe(1);
    expect(ghost.end.getDate()).toBe(5);
    expect(ghost.variance).toMatchObject({ state: "late", finishDays: 3 });
    expect((rows[0] as Task & { variance?: unknown }).variance).toBeDefined();
  });

  it("uses the single baseline date for both ends when one is missing", () => {
    const map = new Map([["a", data("a", { baseline_due_date: "2026-01-05" })]]);
    const ghost = withBaselineRows([bar("a")], map)[1];
    // ช่วงสั้นสุดเหมือนแท่งงานปกติ (normalizeGanttDates)
    expect(ghost.start.getDate()).toBe(5);
    expect(ghost.end > ghost.start).toBe(true);
  });

  it("recognises ghost ids", () => {
    expect(isBaselineRowId(`x${BASELINE_ROW_SUFFIX}`)).toBe(true);
    expect(isBaselineRowId("x")).toBe(false);
    expect(isBaselineRowId(null)).toBe(false);
  });
});
