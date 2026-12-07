import type { ConnectionOptions } from "tls";
import { SUPABASE_ROOT_CA_2021 } from "@/constants/supabaseCa";
import { isLocalDatabaseUrl } from "@/lib/testMode";

/**
 * ตัด sslmode/sslrootcert ออกจาก URL — node-postgres ให้ค่าใน URL ทับ option `ssl` ที่เราตั้ง
 */
export function dbConnectionString(raw: string): string {
  if (!raw) return raw;
  try {
    const url = new URL(raw);
    url.searchParams.delete("sslmode");
    url.searchParams.delete("sslrootcert");
    return url.toString();
  } catch {
    return raw;
  }
}

/**
 * TLS ของการเชื่อมฐานข้อมูล
 * - Postgres ในเครื่อง/CI: ไม่ใช้ SSL
 * - Supabase: เข้ารหัส + ตรวจ cert กับ Supabase Root CA และตรวจชื่อ host (เทียบ verify-full) กันการดักกลางทาง
 *   (Supabase เปิด "Enforce SSL" แล้ว — การเชื่อมแบบไม่เข้ารหัสถูกปฏิเสธ)
 */
export function dbSsl(connectionString: string): false | ConnectionOptions {
  if (isLocalDatabaseUrl(connectionString)) return false;
  return { ca: SUPABASE_ROOT_CA_2021, rejectUnauthorized: true };
}
