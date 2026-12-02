import { describe, expect, it } from "vitest";
import { isActiveAccount, isAllowedGoogleSignIn } from "@/lib/roles";

describe("isActiveAccount", () => {
  it("needs a user id and a non-pending role", () => {
    expect(isActiveAccount("u1", "member")).toBe(true);
    expect(isActiveAccount("u1", "pending")).toBe(false);
    expect(isActiveAccount("u1", " Pending ")).toBe(false);
    expect(isActiveAccount("", "admin")).toBe(false);
    expect(isActiveAccount(undefined, "member")).toBe(false);
  });
});

describe("isAllowedGoogleSignIn", () => {
  const workspace = { email_verified: true, hd: "co.th" };

  it("allows a verified Workspace account on the company domain", () => {
    expect(isAllowedGoogleSignIn("a@co.th", workspace, "co.th")).toBe(true);
    expect(isAllowedGoogleSignIn("A@CO.TH", workspace, "CO.TH")).toBe(true);
  });

  it("fails closed when COMPANY_DOMAIN is not set", () => {
    expect(isAllowedGoogleSignIn("a@co.th", workspace, "")).toBe(false);
    expect(isAllowedGoogleSignIn("a@co.th", workspace, undefined)).toBe(false);
  });

  it("rejects other domains and look-alike domains", () => {
    expect(isAllowedGoogleSignIn("a@gmail.com", workspace, "co.th")).toBe(false);
    expect(isAllowedGoogleSignIn("a@evilco.th", workspace, "co.th")).toBe(false);
  });

  it("rejects a personal Google account that uses the company address (no hd)", () => {
    expect(isAllowedGoogleSignIn("a@co.th", { email_verified: true }, "co.th")).toBe(false);
  });

  it("rejects unverified email or missing profile", () => {
    expect(isAllowedGoogleSignIn("a@co.th", { email_verified: false, hd: "co.th" }, "co.th")).toBe(false);
    expect(isAllowedGoogleSignIn("a@co.th", undefined, "co.th")).toBe(false);
  });

  it("accepts a secondary Workspace domain (hd is the primary domain)", () => {
    expect(isAllowedGoogleSignIn("a@co.th", { email_verified: "true", hd: "group.co.th" }, "co.th")).toBe(true);
  });
});
