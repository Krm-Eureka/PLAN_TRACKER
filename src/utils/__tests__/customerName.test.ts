import { describe, expect, it } from "vitest";
import {
  normalizeCustomerName,
  customerDisplayName,
  customerKey,
  customerMatches,
} from "@/utils/customerName";

describe("normalizeCustomerName", () => {
  it("ignores case, punctuation and company suffixes", () => {
    expect(normalizeCustomerName("Lumentum")).toBe("lumentum");
    expect(normalizeCustomerName("lumentum ")).toBe("lumentum");
    expect(normalizeCustomerName("AMD solution co.,ltd")).toBe("amd solution");
    expect(normalizeCustomerName("Valeo Compressor (Thailand) Co., Ltd.")).toBe("valeo compressor thailand");
    expect(normalizeCustomerName("PTT Public Company Limited")).toBe("ptt");
    expect(normalizeCustomerName("AAT ")).toBe("aat");
  });

  it("handles Thai company words", () => {
    expect(normalizeCustomerName("บริษัท วาเลโอ จำกัด (มหาชน)")).toBe("วาเลโอ");
    expect(normalizeCustomerName("บจก. สยามคูโบต้า")).toBe("สยามคูโบต้า");
  });

  it("keeps distinct sites apart", () => {
    expect(normalizeCustomerName("Valeo Seymour, USA")).not.toBe(normalizeCustomerName("Valeo Mexico TPT"));
  });

  it("does not empty a name that is only a suffix word", () => {
    expect(normalizeCustomerName("Co")).toBe("co");
  });
});

describe("customer display/search", () => {
  const c = { name_en: "Valeo Compressor (Thailand) Co., Ltd.", short_name_en: "VCDA", name_th: "บริษัท วาเลโอ คอมเพรสเซอร์ จำกัด" };
  it("prefers the English short name", () => {
    expect(customerDisplayName(c)).toBe("VCDA");
    expect(customerDisplayName({ name_th: "ไทย" })).toBe("ไทย");
  });
  it("keys on the English name", () => {
    expect(customerKey(c)).toBe("valeo compressor thailand");
  });
  it("matches any name, all words", () => {
    expect(customerMatches(c, "vcda")).toBe(true);
    expect(customerMatches(c, "valeo thai")).toBe(true);
    expect(customerMatches(c, "วาเลโอ")).toBe(true);
    expect(customerMatches(c, "kubota")).toBe(false);
  });
});
