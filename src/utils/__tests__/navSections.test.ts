import { describe, expect, it } from "vitest";
import { activeNavHref, visibleNavSections, type NavSection } from "@/components/layout/navSections";

const SECTIONS: NavSection<null>[] = [
  { title: "Overview", items: [{ name: "Dashboard", href: "/", icon: null }, { name: "Tasks", href: "/tasks", icon: null }] },
  { title: "Organization & Insights", items: [{ name: "Org Chart", href: "/org", icon: null }, { name: "Reports", href: "/reports", icon: null, requires: "reports" }] },
  { title: "Admin only", items: [{ name: "Reports 2", href: "/reports/x", icon: null, requires: "reports" }] },
];

describe("visibleNavSections", () => {
  it("hides Reports without canViewReports but keeps Org Chart in its section", () => {
    const out = visibleNavSections(SECTIONS, { reports: false });
    expect(out.map((s) => s.title)).toEqual(["Overview", "Organization & Insights"]);
    expect(out[1].items.map((i) => i.name)).toEqual(["Org Chart"]);
  });

  it("drops a section when every item is hidden", () => {
    expect(visibleNavSections(SECTIONS, {}).some((s) => s.title === "Admin only")).toBe(false);
  });

  it("shows everything with the permission", () => {
    expect(visibleNavSections(SECTIONS, { reports: true })).toHaveLength(3);
  });
});

describe("activeNavHref", () => {
  const hrefs = ["/", "/tasks", "/projects", "/settings"];
  it.each([
    ["/", "/"],
    ["/tasks", "/tasks"],
    ["/projects/abc", "/projects"],
    ["/settings", "/settings"],
    ["/settings/limits", "/settings"],
    ["/projectsx", ""],
    ["/unknown", ""],
  ])("%s → %s", (path, active) => {
    expect(activeNavHref(path, hrefs)).toBe(active);
  });
});
