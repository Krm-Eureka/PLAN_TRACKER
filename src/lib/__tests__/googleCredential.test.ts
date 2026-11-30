import crypto from "crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { decryptToken, encryptToken } from "@/lib/googleCredential";

describe("google refresh token encryption", () => {
  const k = crypto.randomBytes(32);

  it("round-trips and never stores the plain token", () => {
    const blob = encryptToken("1//refresh-token-value", k)!;
    expect(blob).not.toContain("refresh-token-value");
    expect(decryptToken(blob, k)).toBe("1//refresh-token-value");
  });

  it("uses a fresh IV each time", () => {
    expect(encryptToken("same", k)).not.toBe(encryptToken("same", k));
  });

  it("rejects tampering or a wrong key", () => {
    const blob = encryptToken("secret", k)!;
    const parts = blob.split(".");
    parts[3] = Buffer.from("tampered").toString("base64url");
    expect(decryptToken(parts.join("."), k)).toBeNull();
    expect(decryptToken(blob, crypto.randomBytes(32))).toBeNull();
    expect(decryptToken("garbage", k)).toBeNull();
  });
});
