import { describe, expect, it } from "vitest";
import { ISSUE_STATUSES, issueStatusOptions } from "@/constants/issues";

describe("issueStatusOptions (dropdown matches what the server allows)", () => {
  it("project team: every status", () => {
    expect(issueStatusOptions("Open", { canEdit: true, isMine: false })).toEqual([...ISSUE_STATUSES]);
    expect(issueStatusOptions("Closed", { canEdit: true, isMine: true })).toEqual([...ISSUE_STATUSES]);
  });

  it("reporter without project rights: keep or cancel (close) while still open", () => {
    expect(issueStatusOptions("Open", { canEdit: false, isMine: true })).toEqual(["Open", "Closed"]);
    expect(issueStatusOptions("In Progress", { canEdit: false, isMine: true })).toEqual(["In Progress", "Closed"]);
  });

  it("reporter of an already resolved/closed issue, or anyone else: read-only", () => {
    expect(issueStatusOptions("Resolved", { canEdit: false, isMine: true })).toEqual(["Resolved"]);
    expect(issueStatusOptions("Closed", { canEdit: false, isMine: true })).toEqual(["Closed"]);
    expect(issueStatusOptions("Open", { canEdit: false, isMine: false })).toEqual(["Open"]);
  });
});
