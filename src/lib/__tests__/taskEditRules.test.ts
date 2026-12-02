import { describe, expect, it } from "vitest";
import { restrictedTaskChanges } from "@/lib/taskEditRules";

const existing = {
  task_name: "Wiring panel A",
  assignee_id: "u1, u2",
  start_date: "2026-12-01",
  due_date: "2026-12-10",
  priority: "High",
  parent_task_id: null,
  custom_data: { task_type: "install", phase_tags: ["MP1"] },
};

describe("restrictedTaskChanges (assignee-only editors)", () => {
  it("the full edit form sent back unchanged is allowed", () => {
    expect(
      restrictedTaskChanges(existing, {
        task_name: " Wiring panel A ",
        assigneeIds: ["U2", "u1"],
        start_date: "2026-12-01",
        due_date: "2026-12-10",
        priority: "High",
        parent_task_id: null,
        custom_data: { phase_tags: ["MP1"], task_type: "install" },
      })
    ).toEqual([]);
  });

  it("treats null and empty parent / missing fields as unchanged", () => {
    expect(restrictedTaskChanges(existing, { parent_task_id: "" })).toEqual([]);
    expect(restrictedTaskChanges(existing, {})).toEqual([]);
  });

  it("flags every field an assignee may not change", () => {
    expect(
      restrictedTaskChanges(existing, {
        task_name: "Renamed",
        assigneeIds: ["u1"],
        start_date: "2026-12-02",
        due_date: "2026-12-31",
        priority: "Low",
        parent_task_id: "t-other",
        custom_data: { task_type: "test" },
      })
    ).toEqual(["task_name", "assignee", "start_date", "due_date", "priority", "parent_task", "custom_data"]);
  });

  it("compares dates after normalising the stored format", () => {
    const legacy = { ...existing, due_date: "2026-12-10T00:00:00.000Z" };
    expect(restrictedTaskChanges(legacy, { due_date: "2026-12-10" })).toEqual([]);
  });
});
