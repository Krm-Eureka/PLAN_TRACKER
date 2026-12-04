import { describe, expect, it } from "vitest";
import { formatVarianceDays, isBehindBaseline, projectFinishVariance, taskVariance } from "@/utils/baseline";

describe("taskVariance", () => {
  it("marks tasks without a baseline as new", () => {
    expect(taskVariance({ start_date: "2026-01-01", due_date: "2026-01-05" })).toEqual({ state: "new", startDays: null, finishDays: null });
  });
  it("compares finish first, in calendar days", () => {
    const v = taskVariance({ start_date: "2026-01-02", due_date: "2026-01-08", baseline_start_date: "2026-01-01", baseline_due_date: "2026-01-05" });
    expect(v).toEqual({ state: "late", startDays: 1, finishDays: 3 });
  });
  it("early and on track", () => {
    expect(taskVariance({ due_date: "2026-01-03", baseline_due_date: "2026-01-05" }).state).toBe("early");
    expect(taskVariance({ due_date: "2026-01-05", baseline_due_date: "2026-01-05" }).state).toBe("on_track");
  });
  it("falls back to start when there is no finish", () => {
    expect(taskVariance({ start_date: "2026-01-03", baseline_start_date: "2026-01-01" })).toMatchObject({ state: "late", startDays: 2, finishDays: null });
  });
  it("no_dates when the current dates were cleared", () => {
    expect(taskVariance({ start_date: "", due_date: "", baseline_start_date: "2026-01-01", baseline_due_date: "2026-01-05" }).state).toBe("no_dates");
  });
  it("crosses month and year boundaries", () => {
    expect(taskVariance({ due_date: "2027-01-02", baseline_due_date: "2026-12-30" }).finishDays).toBe(3);
  });
});

describe("project variance", () => {
  it("null before the first baseline", () => {
    expect(projectFinishVariance({ end_date: "2026-02-01", baseline_end_date: "2026-01-01", baseline_version: 0 })).toBeNull();
    expect(isBehindBaseline({ end_date: "2026-02-01", baseline_end_date: "2026-01-01", baseline_version: 0 })).toBe(false);
  });
  it("behind when the end moved later", () => {
    expect(isBehindBaseline({ end_date: "2026-01-10", baseline_end_date: "2026-01-01", baseline_version: 2 })).toBe(true);
    expect(isBehindBaseline({ end_date: "2026-01-01", baseline_end_date: "2026-01-01", baseline_version: 1 })).toBe(false);
    expect(isBehindBaseline({ end_date: "", baseline_end_date: "2026-01-01", baseline_version: 1 })).toBe(false);
  });
  it("formats days", () => {
    expect([formatVarianceDays(3), formatVarianceDays(-2), formatVarianceDays(0), formatVarianceDays(null)]).toEqual(["+3d", "-2d", "0d", "—"]);
  });
});
