import { describe, expect, it } from "vitest";
import { buildChange, normalizeAuditDetails, readAuditDetails, sameValue } from "@/utils/auditDiff";
import { MASK_LIMITS, REDACTED, isSecretKey, maskSensitive, maskString } from "@/utils/sensitive";
import { csvCell, csvRow, spreadsheetText } from "@/utils/csvSafe";
import { decodeCursor, encodeCursor, newerThan, olderThan } from "@/utils/cursor";
import { AUDIT_EXPORT_HEADERS, auditExportRow } from "@/utils/auditExport";
import { bangkokDateTime, bangkokDayBoundary } from "@/utils/date";

describe("auditDiff", () => {
  it("sameValue ignores key order and treats undefined as null", () => {
    expect(sameValue({ a: 1, b: [1, 2] }, { b: [1, 2], a: 1 })).toBe(true);
    expect(sameValue(undefined, null)).toBe(true);
    expect(sameValue("1", 1)).toBe(false);
  });

  it("buildChange keeps only fields that were sent and changed", () => {
    const r = buildChange({ status: "To Do", due: "2026-12-01", name: "A" }, { status: "Done", due: "2026-12-01", name: undefined });
    expect(r).toEqual({ before: { status: "To Do" }, after: { status: "Done" }, changed_fields: ["status"] });
  });

  it("normalizes legacy {field:{from,to}} details to v2 with meta and reason", () => {
    const v2 = normalizeAuditDetails({ status: { from: "To Do", to: "Done" }, note: "x", reason: "late" });
    expect(v2).toEqual({
      v: 2,
      before: { status: "To Do" },
      after: { status: "Done" },
      changed_fields: ["status"],
      meta: { note: "x" },
      reason: "late",
    });
  });

  it("passes v2 through and lets the reason param win; caps reason at 1000 chars", () => {
    const d = { v: 2 as const, changed_fields: [], reason: "old" };
    expect(normalizeAuditDetails(d, "new")?.reason).toBe("new");
    expect(normalizeAuditDetails(null, "y".repeat(1500))?.reason).toHaveLength(1000);
  });

  it("returns null when there is nothing to store", () => {
    expect(normalizeAuditDetails(null)).toBeNull();
    expect(normalizeAuditDetails({ a: undefined })).toBeNull();
  });

  it("readAuditDetails reads both v2 and legacy rows", () => {
    expect(readAuditDetails({ status: { from: "A", to: "B" } }).changes).toEqual([{ field: "status", before: "A", after: "B" }]);
    const v2 = readAuditDetails({ v: 2, before: { x: 1 }, after: { x: 2 }, changed_fields: ["x"], reason: "r", meta: { m: 1 } });
    expect(v2).toEqual({ changes: [{ field: "x", before: 1, after: 2 }], reason: "r", meta: { m: 1 } });
    expect(readAuditDetails(null)).toEqual({ changes: [], meta: {} });
    expect(readAuditDetails("text")).toEqual({ changes: [], meta: { value: "text" } });
  });
});

describe("sensitive masking", () => {
  it("detects secret keys", () => {
    for (const k of ["password", "access_token", "client_secret", "Cookie", "api_key", "code_verifier", "otp"]) {
      expect(isSecretKey(k)).toBe(true);
    }
    for (const k of ["status", "task_name", "description", "token_count_x"]) expect(isSecretKey(k)).toBe(false);
  });

  it("masks tokens inside strings", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";
    expect(maskString(`token ${jwt}`)).toBe(`token ${REDACTED}`);
    expect(maskString("Authorization: Bearer ya29.a0AfB_byC1234567890xyz")).toBe(`Authorization: Bearer ${REDACTED}`);
    expect(maskString("Bearer of bad news")).toBe("Bearer of bad news");
    expect(maskString("code LINK-AB12CD")).toBe("code LINK-••••");
    expect(maskString("x".repeat(MASK_LIMITS.stringLength + 10)).length).toBe(MASK_LIMITS.stringLength + 1);
  });

  it("masks secret keys deeply and limits size", () => {
    const out = maskSensitive({ a: { password: "p", nested: { refresh_token: "t", ok: 1 } }, empty_token: "" }) as Record<string, any>;
    expect(out.a.password).toBe(REDACTED);
    expect(out.a.nested).toEqual({ refresh_token: REDACTED, ok: 1 });
    expect(out.empty_token).toBe("");
    const arr = maskSensitive(Array.from({ length: 60 }, (_, i) => i)) as unknown[];
    expect(arr).toHaveLength(MASK_LIMITS.arrayItems + 1);
    let deep: Record<string, unknown> = { v: 1 };
    for (let i = 0; i < 10; i++) deep = { d: deep };
    expect(JSON.stringify(maskSensitive(deep))).toContain("[…]");
  });
});

describe("csvSafe", () => {
  it("neutralises formula-looking text", () => {
    expect(spreadsheetText("=HYPERLINK(\"x\")")).toBe("'=HYPERLINK(\"x\")");
    for (const s of ["+1", "-1", "@SUM", "\tx", "\rx"]) expect(spreadsheetText(s).startsWith("'")).toBe(true);
    expect(spreadsheetText("normal")).toBe("normal");
    expect(spreadsheetText(null)).toBe("");
    expect(spreadsheetText({ a: 1 })).toBe('{"a":1}');
  });

  it("quotes per RFC 4180", () => {
    expect(csvCell('a "b", c')).toBe('"a ""b"", c"');
    expect(csvCell("line\nbreak")).toBe('"line\nbreak"');
    expect(csvRow(["a", "=1+1", null])).toBe("a,'=1+1,");
  });
});

describe("cursor", () => {
  it("round-trips and rejects junk", () => {
    const c = encodeCursor({ created_at: new Date("2026-12-02T03:04:05.006Z"), id: "0193-abc" });
    expect(decodeCursor(c)).toEqual({ t: "2026-12-02T03:04:05.006Z", id: "0193-abc" });
    expect(decodeCursor("not-base64!")).toBeNull();
    expect(decodeCursor(Buffer.from(JSON.stringify({ t: "bad", id: "x" })).toString("base64url"))).toBeNull();
    expect(decodeCursor(Buffer.from(JSON.stringify({ t: "2026-01-01", id: "" })).toString("base64url"))).toBeNull();
    expect(decodeCursor("")).toBeNull();
    expect(decodeCursor("x".repeat(501))).toBeNull();
  });

  it("builds keyset conditions on (created_at, id)", () => {
    const c = { t: "2026-12-02T00:00:00.000Z", id: "b" };
    const t = new Date(c.t);
    expect(olderThan(c)).toEqual({ OR: [{ created_at: { lt: t } }, { created_at: t, id: { lt: "b" } }] });
    expect(newerThan(c)).toEqual({ OR: [{ created_at: { gt: t } }, { created_at: t, id: { gt: "b" } }] });
  });
});

describe("audit export row", () => {
  it("uses Bangkok time, lists changed fields and blocks formulas", () => {
    const row = auditExportRow({
      created_at: "2026-12-01T18:30:00.000Z",
      action: "UPDATE TASK",
      project_name: "=cmd|' /C calc'!A0",
      user_name: "A",
      user_email: "a@x",
      source: "WEB",
      entity_type: "task",
      entity_id: "t1",
      project_id: "p1",
      details: { v: 2, before: { status: "A" }, after: { status: "B" }, changed_fields: ["status"], reason: "fix" },
    });
    expect(row).toHaveLength(AUDIT_EXPORT_HEADERS.length);
    expect(row[0]).toBe("2026-12-02 01:30:00");
    expect(row[3].startsWith("'=")).toBe(true);
    expect(row[10]).toBe("status");
    expect(row[11]).toBe("fix");
  });
});

describe("Bangkok day helpers", () => {
  it("converts Bangkok day boundaries to UTC", () => {
    expect(bangkokDayBoundary("2026-12-02")?.toISOString()).toBe("2026-12-01T17:00:00.000Z");
    expect(bangkokDayBoundary("2026-12-02", true)?.toISOString()).toBe("2026-12-02T16:59:59.999Z");
    expect(bangkokDayBoundary("02/12/2026")).toBeNull();
    expect(bangkokDateTime("2026-12-31T17:00:00Z")).toBe("2027-01-01 00:00:00");
  });
});
