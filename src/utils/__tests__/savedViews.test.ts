import { describe, expect, it } from "vitest";
import {
  activeSavedView,
  canonicalViewQuery,
  clearedViewHref,
  hasViewFilters,
  savedViewHref,
  selectedViewParam,
  shouldApplyDefault,
} from "@/utils/savedViews";
import { savedViewCreatePayload, savedViewDefaultPayload, savedViewUpdatePayload } from "@/lib/validation";

describe("canonicalViewQuery", () => {
  it("keeps only the page's keys, sorted, first value, trimmed, no empties", () => {
    expect(canonicalViewQuery("projects", "?status=active&page=3&scope=all&search=%20x%20&sv=abc&foo=1&status=done")).toBe(
      "scope=all&search=x&status=active"
    );
    expect(canonicalViewQuery("activity", { from: "2026-01-01", actor: "u1", q: "" })).toBe("actor=u1");
  });
  it("drops values that are too long", () => {
    expect(canonicalViewQuery("tasks", { q: "x".repeat(201), status: "todo" })).toBe("status=todo");
  });
  it("gives the same string regardless of order", () => {
    expect(canonicalViewQuery("calendar", "q=a&view=month")).toBe(canonicalViewQuery("calendar", new URLSearchParams("view=month&q=a")));
  });
});

describe("default view rules", () => {
  it("applies only with no filters and no sv", () => {
    expect(shouldApplyDefault("projects", "")).toBe(true);
    expect(shouldApplyDefault("projects", "page=2")).toBe(true);
    expect(shouldApplyDefault("projects", "status=done")).toBe(false);
    expect(shouldApplyDefault("projects", "sv=none")).toBe(false);
    expect(hasViewFilters("activity", "from=2026-01-01")).toBe(false);
    expect(selectedViewParam("a=1")).toBeNull();
  });
});

describe("links", () => {
  it("builds view and clear links", () => {
    expect(savedViewHref("projects", { id: "v1", query: "status=done&junk=1" })).toBe("/projects?status=done&sv=v1");
    expect(savedViewHref("activity", { id: "v2", query: "" })).toBe("/settings?sv=v2");
    expect(clearedViewHref("tasks")).toBe("/tasks?sv=none");
  });
});

describe("activeSavedView", () => {
  const views = [
    { id: "a", query: "status=done" },
    { id: "b", query: "scope=all&status=active" },
  ];
  it("follows sv and flags changed filters", () => {
    expect(activeSavedView("projects", views, "status=done&sv=a")).toEqual({ view: views[0], modified: false });
    expect(activeSavedView("projects", views, "status=hold&sv=a")).toEqual({ view: views[0], modified: true });
  });
  it("matches by filters when no sv, none when cleared or unknown", () => {
    expect(activeSavedView("projects", views, "status=active&scope=all").view).toBe(views[1]);
    expect(activeSavedView("projects", views, "sv=none")).toEqual({ view: null, modified: false });
    expect(activeSavedView("projects", views, "status=x&sv=ghost")).toEqual({ view: null, modified: false });
  });
});

describe("payload validation", () => {
  it("checks page, name and visibility", () => {
    expect(savedViewCreatePayload.safeParse({ page: "projects", name: " Mine ", query: "" }).data).toMatchObject({ name: "Mine", visibility: "PRIVATE" });
    expect(savedViewCreatePayload.safeParse({ page: "nope", name: "x", query: "" }).success).toBe(false);
    expect(savedViewCreatePayload.safeParse({ page: "tasks", name: "  ", query: "" }).success).toBe(false);
    expect(savedViewCreatePayload.safeParse({ page: "tasks", name: "x".repeat(61), query: "" }).success).toBe(false);
    expect(savedViewCreatePayload.safeParse({ page: "tasks", name: "x", query: "", visibility: "PUBLIC" }).success).toBe(false);
    expect(savedViewUpdatePayload.safeParse({}).success).toBe(false);
    expect(savedViewDefaultPayload.safeParse({ page: "issues", view_id: null }).success).toBe(true);
  });
});
