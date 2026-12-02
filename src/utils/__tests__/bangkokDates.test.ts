import { describe, expect, it } from "vitest";
import { addDaysYMD, diffDaysYMD, isDateOverdue, overdueDeadline, todayBangkok, toYMD } from "@/utils/date";
import { getOnHoldResumeDates, isTaskNearOverdue, isTaskOverdue, taskProgressPatch } from "@/utils/status";

/**
 * ทุกเคสต้องได้ผลเดียวกันไม่ว่าเครื่องจะเป็น UTC (Vercel) หรือ Asia/Bangkok (เบราว์เซอร์)
 * รันด้วย:  TZ=UTC npx vitest run   และ   TZ=Asia/Bangkok npx vitest run
 */
const bkk = (iso: string) => new Date(`${iso}+07:00`); // เวลาไทย → instant

describe(`Bangkok dates (process TZ = ${Intl.DateTimeFormat().resolvedOptions().timeZone})`, () => {
  it("today is the Thai date, also between 00:00 and 06:59", () => {
    expect(todayBangkok(bkk("2026-12-11T01:00:00"))).toBe("2026-12-11");
    expect(todayBangkok(bkk("2026-12-11T06:59:00"))).toBe("2026-12-11");
    expect(todayBangkok(bkk("2026-12-10T23:59:00"))).toBe("2026-12-10");
  });

  it("reads stored dates: YYYY-MM-DD, legacy DD/MM/YYYY and ISO timestamps", () => {
    expect(toYMD("2026-12-05")).toBe("2026-12-05");
    expect(toYMD("05/12/2026")).toBe("2026-12-05"); // new Date() would give 12 May
    expect(toYMD("25/12/2026")).toBe("2026-12-25"); // new Date() would give Invalid Date
    expect(toYMD("12/25/2026")).toBe("2026-12-25"); // stray MM/DD
    expect(toYMD("2026-12-09T17:00:00.000Z")).toBe("2026-12-10"); // Thai midnight stored in UTC
    expect(toYMD("2026-02-30")).toBe("");
    expect(toYMD("garbage")).toBe("");
    expect(toYMD(null)).toBe("");
  });

  it("adds and diffs days without timezone drift", () => {
    expect(addDaysYMD("05/12/2026", 7)).toBe("2026-12-12");
    expect(addDaysYMD("2026-12-30", 3)).toBe("2027-01-02");
    expect(addDaysYMD("2026-03-01", -1)).toBe("2026-02-28");
    expect(diffDaysYMD("2026-12-01", "2026-12-31")).toBe(30);
    expect(diffDaysYMD("x", "2026-12-31")).toBeNull();
  });

  it("deadline is 09:00 Thai time the day after the due date", () => {
    expect(overdueDeadline("2026-12-10")!.toISOString()).toBe("2026-12-11T02:00:00.000Z");
    expect(overdueDeadline("10/12/2026")!.toISOString()).toBe("2026-12-11T02:00:00.000Z");
  });

  it("overdue flips at 09:00 Thai time on server and browser alike", () => {
    expect(isTaskOverdue("In Progress", "2026-12-10", bkk("2026-12-11T08:59:00"))).toBe(false);
    expect(isTaskOverdue("In Progress", "2026-12-10", bkk("2026-12-11T09:01:00"))).toBe(true);
    expect(isTaskOverdue("In Progress", "25/12/2026", bkk("2026-12-26T10:00:00"))).toBe(true);
    expect(isTaskOverdue("Done", "2026-12-10", bkk("2027-01-01T00:00:00"))).toBe(false);
    expect(isDateOverdue("2026-12-10", bkk("2026-12-11T09:01:00"))).toBe(true);
  });

  it("near-overdue alert window is 08:30–09:00 Thai time (not 15:30–16:00)", () => {
    expect(isTaskNearOverdue("To Do", "2026-12-10", 30, bkk("2026-12-11T08:45:00"))).toBe(true);
    expect(isTaskNearOverdue("To Do", "2026-12-10", 30, bkk("2026-12-11T08:15:00"))).toBe(false);
    expect(isTaskNearOverdue("To Do", "2026-12-10", 30, bkk("2026-12-11T15:45:00"))).toBe(false);
  });

  it("resuming from On Hold keeps the duration and starts today (Thai date)", () => {
    expect(getOnHoldResumeDates("On Hold", "In Progress", "2026-12-01", "2026-12-08", "2026-12-20")).toEqual({
      start_date: "2026-12-20",
      due_date: "2026-12-27",
    });
    expect(getOnHoldResumeDates("On Hold", "In Progress", "01/12/2026", "08/12/2026", "2026-12-20")).toEqual({
      start_date: "2026-12-20",
      due_date: "2026-12-27",
    });
  });
});

describe("taskProgressPatch (same rule for web, status API and LINE)", () => {
  const base = { status: "To Do", percent_complete: "0", due_date: "2026-12-10", update_date: null };
  const today = "2026-12-11";

  it("100% means Done, Done means 100% with today's Thai date", () => {
    expect(taskProgressPatch({ existing: { ...base, status: "In Progress" }, percent: 100, today })).toEqual({
      status: "Done",
      percent_complete: "100",
      update_date: today,
      is_delay: true,
    });
    expect(taskProgressPatch({ existing: base, status: "Done", today }).percent_complete).toBe("100");
  });

  it("progress on a To Do task moves it to In Progress", () => {
    const p = taskProgressPatch({ existing: base, percent: 30, today: "2026-12-01" });
    expect(p).toEqual({ status: "In Progress", percent_complete: "30", update_date: null, is_delay: false });
  });

  it("leaving Done clears the finish date; staying Done keeps it", () => {
    const done = { ...base, status: "Done", percent_complete: "100", update_date: "2026-12-05" };
    expect(taskProgressPatch({ existing: done, status: "In Progress", today }).update_date).toBeNull();
    expect(taskProgressPatch({ existing: done, status: "Done", percent: 100, today }).update_date).toBe("2026-12-05");
  });

  it("finished on time is not delayed; cancelled never is", () => {
    expect(taskProgressPatch({ existing: base, status: "Done", today: "2026-12-10" }).is_delay).toBe(false);
    expect(taskProgressPatch({ existing: base, status: "Cancel", today: "2027-01-01" })).toMatchObject({
      percent_complete: "0",
      is_delay: false,
    });
  });

  it("uses a due date changed in the same edit", () => {
    expect(taskProgressPatch({ existing: base, status: "In Progress", dueDate: "2026-12-31", today }).is_delay).toBe(false);
  });
});

describe("taskProgressPatch: leaving Done (phase 7 regression fix)", () => {
  const done = { status: "Done", percent_complete: "100", due_date: "2026-12-10", update_date: "2026-12-09" };
  const today = "2026-12-11";

  it("Done → On Hold stays On Hold (did bounce back to Done)", () => {
    expect(taskProgressPatch({ existing: done, status: "On Hold", today })).toMatchObject({ status: "On Hold", percent_complete: "75", update_date: null });
  });

  it("every non-finished target keeps its status when no % is typed", () => {
    for (const st of ["To Do", "In Progress", "Review", "On Hold"]) {
      expect(taskProgressPatch({ existing: done, status: st, today }).status).toBe(st);
    }
  });

  it("a typed 100% still means Done", () => {
    expect(taskProgressPatch({ existing: { ...done, status: "On Hold", percent_complete: "40" }, status: "On Hold", percent: 100, today }).status).toBe("Done");
  });
});
