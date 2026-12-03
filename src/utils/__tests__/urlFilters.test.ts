import { describe, expect, it } from "vitest";
import { formatFlag, formatList, parseChoice, parseFlag, parseList } from "@/utils/urlFilters";
import { canonicalViewQuery } from "@/utils/savedViews";

describe("list values", () => {
  it("parses, dedupes, trims and filters to allowed values", () => {
    expect(parseList(" b,a,,b ")).toEqual(["b", "a"]);
    expect(parseList("todo,evil,done", ["todo", "done"])).toEqual(["todo", "done"]);
    expect(parseList(null)).toEqual([]);
  });
  it("formats sorted so equal selections give equal URLs", () => {
    expect(formatList(new Set(["review", "overdue"]))).toBe("overdue,review");
    expect(formatList(["b", "a", "b", ""])).toBe("a,b");
    expect(formatList([])).toBe("");
  });
});

describe("flags and choices", () => {
  it("keeps defaults out of the URL", () => {
    expect(formatFlag(true, true)).toBe("");
    expect(formatFlag(false, true)).toBe("0");
    expect(formatFlag(true, false)).toBe("1");
    expect(parseFlag("0", true)).toBe(false);
    expect(parseFlag("1", false)).toBe(true);
    expect(parseFlag("junk", true)).toBe(true);
    expect(parseFlag(undefined, false)).toBe(false);
  });
  it("falls back on unknown choices", () => {
    expect(parseChoice("year", ["6m", "year", "all"] as const, "6m")).toBe("year");
    expect(parseChoice("<script>", ["6m", "year", "all"] as const, "6m")).toBe("6m");
    expect(parseChoice(null, ["a"] as const, "a")).toBe("a");
  });
});

describe("page filters fit their saved-view keys", () => {
  it("keeps each page's own params and drops date/paging ones", () => {
    expect(canonicalViewQuery("tasks", "status=Done&mine=1&q=wire&closed=all")).toBe("mine=1&q=wire&status=Done");
    expect(canonicalViewQuery("issues", "status=In+Progress&q=x&page=2")).toBe("q=x&status=In+Progress");
    expect(canonicalViewQuery("timeline", "range=year&status=done&q=")).toBe("range=year&status=done");
    expect(canonicalViewQuery("calendar", "week=2026-W49&team=all&cat=overdue,review&layers=none&keydays=0")).toBe(
      "cat=overdue%2Creview&keydays=0&layers=none&team=all"
    );
  });
});
