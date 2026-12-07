import { describe, expect, it } from "vitest";
import { createHash, X509Certificate } from "crypto";
import { dbConnectionString, dbSsl } from "@/lib/dbTls";
import { SUPABASE_ROOT_CA_2021 } from "@/constants/supabaseCa";

/** TLS ของฐานข้อมูล: Supabase ต้องตรวจ cert เสมอ, Postgres ในเครื่อง/CI ไม่ใช้ SSL */
describe("dbSsl", () => {
  it("verifies Supabase connections against the Supabase Root CA", () => {
    const ssl = dbSsl("postgresql://u:p@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres");
    expect(ssl).not.toBe(false);
    if (!ssl) return;
    expect(ssl.rejectUnauthorized).toBe(true);
    expect(ssl.ca).toBe(SUPABASE_ROOT_CA_2021);
    expect(ssl.checkServerIdentity).toBeUndefined(); // ตรวจชื่อ host ด้วย (verify-full)
  });
  it("uses no SSL for a local database", () => {
    expect(dbSsl("postgresql://postgres:postgres@localhost:5432/it_tracker_e2e")).toBe(false);
    expect(dbSsl("postgresql://postgres:postgres@127.0.0.1:5432/x")).toBe(false);
  });
  it("embeds the expected CA (fingerprint) and it is still valid", () => {
    const cert = new X509Certificate(SUPABASE_ROOT_CA_2021);
    expect(cert.subject).toContain("CN=Supabase Root 2021 CA");
    expect(cert.fingerprint256).toBe("80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA");
    expect(new Date(cert.validTo).getTime()).toBeGreaterThan(Date.now());
    expect(createHash("sha256").update(cert.raw).digest("hex")).toHaveLength(64);
  });
});

describe("dbConnectionString", () => {
  it("drops sslmode/sslrootcert so they cannot override the ssl option", () => {
    const out = dbConnectionString("postgresql://u:p@h.supabase.com:6543/postgres?sslmode=require&pgbouncer=true&sslrootcert=x");
    expect(out).not.toMatch(/sslmode|sslrootcert/);
    expect(out).toContain("pgbouncer=true");
    expect(dbConnectionString("")).toBe("");
  });
});
