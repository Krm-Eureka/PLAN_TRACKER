import { describe, expect, it } from "vitest";
import { shortPersonName } from "./personName";

describe("shortPersonName", () => {
  it("uses first name and surname initial", () => {
    expect(shortPersonName({ name_en: "Witsarut Khamsri" })).toBe("Witsarut K.");
    expect(shortPersonName({ name_en: "  mr. john   smith " })).toBe("john S.");
  });
  it("falls back to Thai, nickname, then email", () => {
    expect(shortPersonName({ name_th: "สมชาย ใจดี" })).toBe("สมชาย ใ.");
    expect(shortPersonName({ name_en: "Ann" })).toBe("Ann");
    expect(shortPersonName({ nickname: "Ron" })).toBe("Ron");
    expect(shortPersonName({ email: "a.b@x.co" })).toBe("a.b");
    expect(shortPersonName(null)).toBe("");
  });
});
