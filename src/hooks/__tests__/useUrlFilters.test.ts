import { afterEach, describe, expect, it, vi } from "vitest";
import { replaceUrlShallow } from "@/hooks/useUrlFilters";

describe("replaceUrlShallow", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("passes null state so Next.js syncs useSearchParams (state with __NA is treated as internal and ignored)", () => {
    const replaceState = vi.fn();
    vi.stubGlobal("window", { history: { state: { __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: {} }, replaceState } });
    replaceUrlShallow("/timeline?range=year");
    expect(replaceState).toHaveBeenCalledWith(null, "", "/timeline?range=year");
  });
});
