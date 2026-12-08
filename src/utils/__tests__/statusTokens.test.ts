import { describe, expect, it } from "vitest";
import {
  ISSUE_STATUS_ORDER,
  PROJECT_STATUS_VALUES,
  STATUS_TOKENS,
  TASK_CHART_ORDER,
  TASK_STATUS_VALUES,
  anyStatusKey,
  issueStatusKey,
  projectStatusKey,
  statusRgb,
  taskStatusKey,
} from "@/constants/statusTokens";
import { normalizeTaskStatus } from "@/constants/status";
import { getStatusColor, getStatusTextColor, STATUS_COLUMN_META, standardizeStatus } from "@/utils/status";
import { getStatusPdfColor } from "@/utils/pdf/pdfColors";
import { BOARD_CATEGORIES } from "@/utils/weeklyBoard";

describe("standard status lists", () => {
  it("task values match normalizeTaskStatus output, in the standard order", () => {
    expect(TASK_STATUS_VALUES).toEqual(["To Do", "In Progress", "Review", "On Hold", "Done", "Cancel"]);
    for (const v of TASK_STATUS_VALUES) expect(normalizeTaskStatus(v)).toBe(v);
  });

  it("project and issue lists", () => {
    expect(PROJECT_STATUS_VALUES).toEqual(["Planning", "In Progress", "On Hold", "Done", "Cancelled"]);
    expect(ISSUE_STATUS_ORDER.map((k) => STATUS_TOKENS[k].label)).toEqual(["Open", "In Progress", "Resolved", "Closed"]);
  });
});

describe("taskStatusKey", () => {
  it.each([
    ["To Do", "todo"],
    ["", "todo"],
    ["In Progress", "in_progress"],
    ["doing", "in_progress"],
    ["Review", "review"],
    ["On Hold", "on_hold"],
    ["Hold", "on_hold"],
    ["Done", "done"],
    ["Completed", "done"],
    ["Cancel", "cancel"],
    ["Cancelled", "cancel"],
  ])("%s → %s", (raw, key) => {
    expect(taskStatusKey(raw)).toBe(key);
  });

  it("overdue only for unfinished work (Done / Cancel / On Hold are exempt)", () => {
    expect(taskStatusKey("In Progress", true)).toBe("overdue");
    expect(taskStatusKey("To Do", true)).toBe("overdue");
    expect(taskStatusKey("Review", true)).toBe("overdue");
    expect(taskStatusKey("Done", true)).toBe("done");
    expect(taskStatusKey("Cancel", true)).toBe("cancel");
    expect(taskStatusKey("On Hold", true)).toBe("on_hold");
  });

  it("every task lands in exactly one chart bucket (pie slices add up to the total)", () => {
    const rows: [string, boolean][] = [
      ["Done", false], ["In Progress", true], ["In Progress", false], ["To Do", true],
      ["Review", false], ["Hold", true], ["Cancel", false], ["", false],
    ];
    const counts: Record<string, number> = {};
    for (const [s, o] of rows) {
      const k = taskStatusKey(s, o);
      counts[k] = (counts[k] ?? 0) + 1;
    }
    const sum = TASK_CHART_ORDER.reduce((n, k) => n + (counts[k] ?? 0), 0);
    expect(sum).toBe(rows.length);
  });
});

describe("projectStatusKey / issueStatusKey", () => {
  it("Planning is its own status, not In Progress", () => {
    expect(projectStatusKey("Planning")).toBe("planning");
    expect(projectStatusKey("")).toBe("planning");
    expect(projectStatusKey("In Progress")).toBe("in_progress");
    expect(projectStatusKey("Cancelled")).toBe("cancelled");
    expect(projectStatusKey("In Progress", true)).toBe("overdue");
    expect(projectStatusKey("On Hold", true)).toBe("on_hold");
  });

  it("issue statuses", () => {
    expect(issueStatusKey("Open")).toBe("open");
    expect(issueStatusKey("In Progress")).toBe("in_progress");
    expect(issueStatusKey("Resolved")).toBe("resolved");
    expect(issueStatusKey("Closed")).toBe("closed");
  });
});

describe("color matrix", () => {
  const tone = (raw: string, overdue = false) => STATUS_TOKENS[anyStatusKey(raw, overdue)].tone;

  it("one tone per status everywhere", () => {
    expect(tone("To Do")).toBe("slate");
    expect(tone("Planning")).toBe("slate");
    expect(tone("In Progress")).toBe("blue");
    expect(tone("Review")).toBe("purple");
    expect(tone("On Hold")).toBe("amber");
    expect(tone("Hold")).toBe("amber");
    expect(tone("Done")).toBe("emerald");
    expect(tone("Resolved")).toBe("emerald");
    expect(tone("Cancel")).toBe("muted");
    expect(tone("Cancelled")).toBe("muted");
    expect(tone("Closed")).toBe("muted");
    expect(tone("Open")).toBe("red");
    expect(tone("In Progress", true)).toBe("red");
  });

  it("getStatusColor / text / Kanban meta use the tokens (Cancel is no longer red)", () => {
    expect(getStatusColor("Cancel")).toBe(STATUS_TOKENS.cancel.badge);
    expect(getStatusColor("Cancel")).not.toContain("red");
    expect(getStatusColor("Planning")).toContain("slate");
    expect(getStatusColor("To Do")).not.toContain("bg-white");
    expect(getStatusTextColor("Review")).toBe("text-purple-700");
    expect(Object.keys(STATUS_COLUMN_META)).toEqual(TASK_STATUS_VALUES);
    expect(STATUS_COLUMN_META.Cancel.bg).not.toContain("red");
  });

  it("standardizeStatus returns On Hold (not Hold)", () => {
    expect(standardizeStatus("Hold")).toBe("On Hold");
    expect(standardizeStatus("on hold")).toBe("On Hold");
  });

  it("PDF and Excel colors come from the same tokens", () => {
    const [r, g, b] = STATUS_TOKENS.review.textRgb;
    expect(getStatusPdfColor("Review")).toEqual({ r, g, b });
    expect(getStatusPdfColor("To Do")).toEqual({ r: 51, g: 65, b: 85 });
    expect(statusRgb("in_progress")).toEqual({ r: 59, g: 130, b: 246 });
    expect(STATUS_TOKENS.done.argb).toBe("FF10B981");
  });

  it("Team Calendar uses the standard names", () => {
    expect(BOARD_CATEGORIES.map((c) => c.label)).toEqual(["Overdue", "In Progress", "Review", "To Do", "On Hold", "Done"]);
  });
});
