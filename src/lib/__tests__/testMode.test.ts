import { describe, expect, it } from "vitest";
import { isLocalDatabaseUrl, resolveTestMode } from "@/lib/testMode";

/** โหมด E2E ข้าม login เป็น Super Admin → ต้องใช้กับฐานข้อมูลในเครื่อง/CI เท่านั้น */
describe("test mode guard", () => {
  const local = "postgresql://postgres:postgres@localhost:5432/it_tracker";
  const remote = "postgresql://user:pw@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres";

  it("is off without PLAYWRIGHT_TEST or in production", () => {
    expect(resolveTestMode({ NODE_ENV: "development", SUPABASE_POSTGRES_PRISMA_URL: remote })).toBe(false);
    expect(resolveTestMode({ NODE_ENV: "production", PLAYWRIGHT_TEST: "1", SUPABASE_POSTGRES_PRISMA_URL: remote })).toBe(false);
  });

  it("turns on only with a local database", () => {
    expect(resolveTestMode({ NODE_ENV: "development", PLAYWRIGHT_TEST: "1", SUPABASE_POSTGRES_PRISMA_URL: local })).toBe(true);
    expect(resolveTestMode({ NODE_ENV: "test", PLAYWRIGHT_TEST: "1", SUPABASE_POSTGRES_PRISMA_URL: "postgresql://u:p@127.0.0.1/db" })).toBe(true);
  });

  it("refuses a remote or missing database", () => {
    expect(() => resolveTestMode({ NODE_ENV: "development", PLAYWRIGHT_TEST: "1", SUPABASE_POSTGRES_PRISMA_URL: remote })).toThrow(/local database/);
    expect(() => resolveTestMode({ NODE_ENV: "development", PLAYWRIGHT_TEST: "1" })).toThrow(/local database/);
  });

  it("recognises local hosts only", () => {
    expect(isLocalDatabaseUrl(local)).toBe(true);
    expect(isLocalDatabaseUrl("postgresql://u:p@[::1]:5432/db")).toBe(true);
    expect(isLocalDatabaseUrl("postgresql://u:p@localhost.evil.com/db")).toBe(false);
    expect(isLocalDatabaseUrl("not a url")).toBe(false);
  });
});
