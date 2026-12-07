import { describe, expect, it } from "vitest";
import {
  daysBetween,
  indentTemplateTask,
  insertSubtask,
  moveTemplateTask,
  outdentTemplateTask,
  removeTemplateTask,
  templateNameKey,
  templateTaskDates,
  templateTaskIssues,
  templateTasksFromProject,
  tasksFromTemplate,
} from "@/utils/projectTemplates";
import { templatePayload } from "@/lib/validation";
import { QUOTAS, QUOTA_HARD_MAX } from "@/constants/limits";

const LIMIT = QUOTAS.template_tasks.default;

const r = (key: string, parent_key: string | null = null) => ({ key, parent_key });
const keys = (xs: { key: string; parent_key: string | null }[]) => xs.map((x) => (x.parent_key ? `  ${x.key}` : x.key));

describe("dates", () => {
  it("counts calendar days, 1-day tasks start and end the same day, across months/years", () => {
    expect(templateTaskDates("2026-12-30", 0, 1)).toEqual({ start_date: "2026-12-30", due_date: "2026-12-30" });
    expect(templateTaskDates("2026-12-30", 3, 5)).toEqual({ start_date: "2027-01-02", due_date: "2027-01-06" });
    expect(templateTaskDates("2028-02-27", 1, 2)).toEqual({ start_date: "2028-02-28", due_date: "2028-02-29" });
    expect(daysBetween("2026-01-01", "2026-03-01")).toBe(59);
  });
});

describe("templateTasksFromProject", () => {
  const tasks = [
    { id: "b", parent_task_id: null, task_name: " Build ", start_date: "2026-01-11", due_date: "2026-01-20" },
    { id: "b1", parent_task_id: "b", task_name: "Wiring", start_date: "2026-01-12", due_date: "2026-01-12" },
    { id: "a", parent_task_id: null, task_name: "Design", start_date: "2026-01-01", due_date: "2026-01-05", priority: "High" },
    { id: "x", parent_task_id: "gone", task_name: "Orphan", start_date: null, due_date: null },
    { id: "b1a", parent_task_id: "b1", task_name: "Deep", start_date: "2026-01-15", due_date: "2026-01-14" },
  ];
  it("anchors on the project start and converts dates to offsets/durations", () => {
    const out = templateTasksFromProject(tasks, "2026-01-01");
    expect(keys(out)).toEqual(["b", "  b1", "  b1a", "a", "x"]);
    expect(out[0]).toMatchObject({ task_name: "Build", start_offset_days: 10, duration_days: 10 });
    expect(out[1]).toMatchObject({ parent_key: "b", start_offset_days: 11, duration_days: 1 });
    // ซ้อนลึก → ผูกกับงานหลักบนสุด; วันจบก่อนวันเริ่ม → 1 วัน
    expect(out[2]).toMatchObject({ parent_key: "b", duration_days: 1 });
    expect(out[3]).toMatchObject({ start_offset_days: 0, duration_days: 5, priority: "High" });
    // ไม่มีวัน → เริ่มวันตั้งต้น ยาว 1 วัน; parent ที่ไม่ได้เลือก → เป็นงานหลัก
    expect(out[4]).toMatchObject({ parent_key: null, start_offset_days: 0, duration_days: 1 });
    expect(templateTaskIssues(out, LIMIT)).toEqual([]);
  });
  it("falls back to the earliest task start and never goes negative", () => {
    const out = templateTasksFromProject(tasks, "");
    expect(out.find((t) => t.key === "a")!.start_offset_days).toBe(0);
    expect(templateTasksFromProject(tasks, "2026-02-01").every((t) => t.start_offset_days === 0)).toBe(true);
  });
});

describe("templateTaskIssues", () => {
  it("accepts a valid list and reports bad structure", () => {
    expect(templateTaskIssues([r("a"), r("a1", "a"), r("b")], LIMIT)).toEqual([]);
    expect(templateTaskIssues([r("a1", "a"), r("a")], LIMIT)[0].message).toMatch(/after its main task/);
    expect(templateTaskIssues([r("a"), r("a1", "a"), r("a2", "a1")], LIMIT)[0].message).toMatch(/one level/);
    expect(templateTaskIssues([r("a"), r("a")], LIMIT)[0].message).toMatch(/twice/);
    expect(templateTaskIssues([r("a", "a")], LIMIT)[0].message).toMatch(/own parent/);
  });
  it("tells the user the limit", () => {
    const many = Array.from({ length: LIMIT + 1 }, (_, i) => r(`t${i}`));
    expect(templateTaskIssues(many, LIMIT)[0].message).toContain(`up to ${LIMIT} tasks`);
    // แอดมินลดเพดาน → เทมเพลตเดิมที่เกินต้องตัดก่อนบันทึก
    expect(templateTaskIssues(many.slice(0, 11), 10)[0].message).toContain("up to 10 tasks");
    expect(templateTaskIssues(many.slice(0, 10), 10)).toEqual([]);
  });
});

describe("editing helpers", () => {
  const list = [r("A"), r("a1", "A"), r("a2", "A"), r("B"), r("C"), r("c1", "C")];
  it("moves main tasks with their subtasks", () => {
    expect(keys(moveTemplateTask(list, 3, -1))).toEqual(["B", "A", "  a1", "  a2", "C", "  c1"]);
    expect(keys(moveTemplateTask(list, 0, 1))).toEqual(["B", "A", "  a1", "  a2", "C", "  c1"]);
    expect(keys(moveTemplateTask(list, 3, 1))).toEqual(["A", "  a1", "  a2", "C", "  c1", "B"]);
    expect(moveTemplateTask(list, 0, -1)).toEqual(list);
    expect(moveTemplateTask(list, 4, 1)).toEqual(list);
  });
  it("moves subtasks only inside their main task", () => {
    expect(keys(moveTemplateTask(list, 1, 1))).toEqual(["A", "  a2", "  a1", "B", "C", "  c1"]);
    expect(moveTemplateTask(list, 2, 1)).toEqual(list);
    expect(moveTemplateTask(list, 1, -1)).toEqual(list);
  });
  it("indents, outdents, removes and inserts", () => {
    expect(keys(indentTemplateTask(list, 3))).toEqual(["A", "  a1", "  a2", "  B", "C", "  c1"]);
    expect(indentTemplateTask(list, 4)).toEqual(list); // C มีงานย่อย → ซ้อน 2 ชั้นไม่ได้
    expect(indentTemplateTask(list, 0)).toEqual(list);
    expect(keys(outdentTemplateTask(list, 1))).toEqual(["A", "  a2", "a1", "B", "C", "  c1"]);
    expect(keys(removeTemplateTask(list, 0))).toEqual(["B", "C", "  c1"]);
    expect(keys(removeTemplateTask(list, 5))).toEqual(["A", "  a1", "  a2", "B", "C"]);
    expect(keys(insertSubtask(list, 0, r("a3")))).toEqual(["A", "  a1", "  a2", "  a3", "B", "C", "  c1"]);
    for (const op of [moveTemplateTask(list, 3, -1), indentTemplateTask(list, 3), outdentTemplateTask(list, 1)]) expect(templateTaskIssues(op, LIMIT)).toEqual([]);
  });
});

describe("templatePayload", () => {
  const base = { name: " Machine M ", tasks: [{ key: "a", task_name: "Kick-off", start_offset_days: 0, duration_days: 1 }] };
  it("normalizes input", () => {
    const d = templatePayload.parse({ ...base, project_type: "md", tasks: [{ ...base.tasks[0], phase_tags: ["kc", "zz", "KC"], task_type: "dev" }] });
    expect(d).toMatchObject({ name: "Machine M", project_type: "MD", is_active: true });
    expect(d.tasks[0]).toMatchObject({ parent_key: null, phase_tags: ["KC"], task_type: "dev", priority: null, description: null });
    expect(templatePayload.parse({ ...base, project_type: "" }).project_type).toBeNull();
    expect(templateNameKey("  Machine M ")).toBe("machine m");
  });
  it("rejects bad values", () => {
    const bad = (over: object) => templatePayload.safeParse({ ...base, ...over }).success;
    expect(bad({ name: " " })).toBe(false);
    expect(bad({ project_type: "M1" })).toBe(false);
    expect(bad({ tasks: [{ ...base.tasks[0], duration_days: 0 }] })).toBe(false);
    expect(bad({ tasks: [{ ...base.tasks[0], start_offset_days: -1 }] })).toBe(false);
    expect(bad({ tasks: [{ ...base.tasks[0], start_offset_days: 1.5 }] })).toBe(false);
    expect(bad({ tasks: [{ ...base.tasks[0], task_name: "" }] })).toBe(false);
    expect(bad({ tasks: [{ ...base.tasks[0], priority: "Urgent" }] })).toBe(false);
    expect(bad({ tasks: Array.from({ length: QUOTA_HARD_MAX.template_tasks + 1 }, (_, i) => ({ ...base.tasks[0], key: `k${i}` })) })).toBe(false);
  });
});

describe("tasksFromTemplate", () => {
  const row = (key: string, parent_key: string | null, over: Record<string, unknown> = {}) => ({
    key,
    parent_key,
    task_name: `T ${key}`,
    description: null,
    priority: null,
    task_type: null,
    phase_tags: [] as string[],
    start_offset_days: 0,
    duration_days: 1,
    ...over,
  });
  const ids = () => {
    let n = 0;
    return () => `id${++n}`;
  };

  it("continues main-task order after existing tasks and numbers subtasks under their parent", () => {
    const existing = [
      { parent_task_id: null, task_order: "1" },
      { parent_task_id: null, task_order: "3" },
      { parent_task_id: "p", task_order: "3.1" },
    ];
    const out = tasksFromTemplate([row("a", null), row("a1", "a"), row("a2", "a"), row("b", null)], "2026-12-01", existing, ids());
    expect(out.map((t) => t.task_order)).toEqual(["4", "4.1", "4.2", "5"]);
    expect(out.map((t) => t.parent_task_id)).toEqual([null, "id1", "id1", null]);
  });

  it("starts at 1 in an empty project", () => {
    expect(tasksFromTemplate([row("a", null)], "2026-12-01", [], ids())[0].task_order).toBe("1");
  });

  it("places dates in calendar days from the anchor (due = start + days - 1)", () => {
    const [t] = tasksFromTemplate([row("a", null, { start_offset_days: 30, duration_days: 3 })], "2026-12-01", [], ids());
    expect(t).toMatchObject({ start_date: "2026-12-31", due_date: "2027-01-02" });
  });

  it("defaults priority to Medium and keeps type / phase tags in custom data", () => {
    const [a, b] = tasksFromTemplate(
      [row("a", null), row("b", null, { priority: "High", task_type: "dev", phase_tags: ["KC"], description: "d" })],
      "2026-12-01",
      [],
      ids()
    );
    expect(a).toMatchObject({ priority: "Medium", description: "", custom_data: {} });
    expect(b).toMatchObject({ priority: "High", description: "d", custom_data: { task_type: "dev", phase_tags: ["KC"] } });
  });
});
