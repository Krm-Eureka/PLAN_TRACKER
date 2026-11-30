import { describe, expect, it } from "vitest";
import { pageMeta, parsePaging } from "./paging";

const sp = (q: string) => new URLSearchParams(q);
const opts = { defaultLimit: 50, maxLimit: 200 };

describe("parsePaging", () => {
  it("uses defaults", () => {
    expect(parsePaging(sp(""), opts)).toEqual({ page: 1, limit: 50, skip: 0 });
  });
  it("caps limit and computes skip", () => {
    expect(parsePaging(sp("page=3&limit=10000"), opts)).toEqual({ page: 3, limit: 200, skip: 400 });
  });
  it("rejects junk", () => {
    expect(parsePaging(sp("page=-2&limit=abc"), opts)).toEqual({ page: 1, limit: 50, skip: 0 });
  });
  it("meta has at least one page", () => {
    expect(pageMeta(0, parsePaging(sp(""), opts)).totalPages).toBe(1);
    expect(pageMeta(101, parsePaging(sp("limit=50"), opts)).totalPages).toBe(3);
  });
});
