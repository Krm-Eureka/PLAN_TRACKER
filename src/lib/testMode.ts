/**
 * Playwright test mode (server-side only).
 *
 * ปิดเสมอใน production: แม้จะตั้ง PLAYWRIGHT_TEST=1 บน Vercel ก็จะไม่ข้ามการ login
 * ห้ามใช้ตัวแปร NEXT_PUBLIC_* ตัดสินสิทธิ์ฝั่ง server เพราะถูกฝังลง bundle ตอน build
 *
 * โหมดนี้ข้ามการ login และสวมสิทธิ์ Super Admin จึงยอมให้ทำงานกับฐานข้อมูลในเครื่อง/CI เท่านั้น
 * (ถ้า .env ชี้ไป Supabase จริง → หยุดทันที ไม่ให้ E2E อ่าน/เขียนข้อมูล production)
 */
const LOCAL_DB_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/** URL ของฐานข้อมูลชี้ไปเครื่องตัวเองหรือไม่ (Postgres ใน Docker / service ของ CI) */
export function isLocalDatabaseUrl(raw: string | undefined): boolean {
  if (!raw) return false;
  try {
    return LOCAL_DB_HOSTS.has(new URL(raw).hostname);
  } catch {
    return false;
  }
}

/** ตรวจกติกาโหมดทดสอบ (แยกเป็นฟังก์ชันเพื่อเขียน unit test ได้) */
export function resolveTestMode(env: { NODE_ENV?: string; PLAYWRIGHT_TEST?: string; SUPABASE_POSTGRES_PRISMA_URL?: string }): boolean {
  if (env.NODE_ENV === "production" || env.PLAYWRIGHT_TEST !== "1") return false;
  if (!isLocalDatabaseUrl(env.SUPABASE_POSTGRES_PRISMA_URL)) {
    throw new Error(
      "PLAYWRIGHT_TEST=1 requires a local database (localhost). Refusing to run test mode against a remote database. See scripts/db/README.md (E2E on your machine)."
    );
  }
  return true;
}

export const IS_TEST_MODE = resolveTestMode(process.env);
