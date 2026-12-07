import { NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/limitService";
import type { RateLimitName } from "@/constants/limits";

/**
 * ใช้ใน route: `const limited = await enforceRateLimit("mail_send", ctx.id); if (limited) return limited;`
 * เกินเพดาน → 429 + Retry-After (ไม่บอกตัวเลขเพดานให้ผู้ใช้)
 */
export async function enforceRateLimit(name: RateLimitName, subject: string | null | undefined): Promise<NextResponse | null> {
  const r = await checkRateLimit(name, subject);
  if (r.ok) return null;
  const minutes = Math.ceil(r.retry_after_sec / 60);
  return NextResponse.json(
    { status: "error", message: `Too many requests. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`, retry_after_sec: r.retry_after_sec },
    { status: 429, headers: { "Retry-After": String(r.retry_after_sec) } }
  );
}

/** IP ของผู้เรียก (Vercel ใส่ x-forwarded-for; ค่าแรก = client) — ใช้กับ route ที่ยังไม่ login เท่านั้น */
export function clientIp(headers: Headers): string | null {
  const xff = headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0]?.trim() || null;
  return headers.get("x-real-ip")?.trim() || null;
}
