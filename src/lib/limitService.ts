import { createHash } from "crypto";
import { v7 as uuidv7 } from "uuid";
import { prisma } from "@/lib/prisma";
import { audit } from "@/lib/logger";
import { isActiveContext, type SessionContext } from "@/lib/permissions";
import { isAdminRole } from "@/lib/roles";
import {
  LIMIT_BY_KEY,
  LIMIT_CACHE_TTL_MS,
  LIMIT_DEFS,
  QUOTAS,
  RATE_LIMITS,
  type LimitRowDto,
  type QuotaName,
  type RateLimitName,
} from "@/constants/limits";
import { effectiveLimit, limitInputProblem, retryAfterSec, windowStart, type EffectiveLimit } from "@/utils/limits";

/**
 * โควต้า/เพดานที่แอดมินแก้ได้ + rate limit (ตัวนับใน Postgres ใช้ร่วมกันทุก instance บน Vercel)
 * - อ่านค่า: cache ต่อ instance 60 วินาที; DB ล่ม = ใช้ค่าเริ่มต้น
 * - rate limit: fail-open (ตัวนับล่มต้องไม่ทำให้ระบบใช้ไม่ได้)
 * - แก้ค่า: เฉพาะ Admin / Super Admin (isAdminRole) + audit ทุกครั้ง
 */
type Row = { key: string; value: number; window_sec: number | null };
let cache: { at: number; rows: Map<string, Row> } | null = null;

async function overrides(): Promise<Map<string, Row>> {
  if (cache && Date.now() - cache.at < LIMIT_CACHE_TTL_MS) return cache.rows;
  try {
    const rows = (await prisma.appLimit.findMany({ select: { key: true, value: true, window_sec: true } })) as Row[];
    cache = { at: Date.now(), rows: new Map(rows.map((r) => [r.key, r])) };
  } catch (e) {
    console.error("limitService: failed to load limits, using defaults", e);
    cache = { at: Date.now(), rows: new Map() };
  }
  return cache.rows;
}

/** ล้าง cache ของ instance นี้ (หลังแอดมินแก้ค่า และใน test) */
export function invalidateLimitCache() {
  cache = null;
}

/** ค่าโควต้าที่ใช้จริง เช่น getQuota("template_tasks") */
export async function getQuota(name: QuotaName): Promise<number> {
  const def = QUOTAS[name];
  return effectiveLimit(def, (await overrides()).get(def.key)).value;
}

export async function getRateRule(name: RateLimitName): Promise<EffectiveLimit & { window_sec: number }> {
  const def = RATE_LIMITS[name];
  const e = effectiveLimit(def, (await overrides()).get(def.key));
  return { value: e.value, window_sec: e.window_sec ?? def.window.default };
}

/** first_block = ครั้งแรกที่เกินใน window นี้ (ใช้ตอบเตือนครั้งเดียว เช่น LINE) */
export type RateCheck = { ok: true } | { ok: false; retry_after_sec: number; first_block: boolean };

/**
 * นับครั้งและตัดสิน (fixed window) — subject = id ผู้ใช้ / IP / LINE user id (เก็บเป็น sha256 ไม่เก็บค่าจริง)
 * ไม่มี subject หรือ DB ล่ม = ปล่อยผ่าน
 */
export async function checkRateLimit(name: RateLimitName, subject: string | null | undefined, nowMs = Date.now()): Promise<RateCheck> {
  if (!subject) return { ok: true };
  try {
    const rule = await getRateRule(name);
    const bucket = `${RATE_LIMITS[name].key}:${createHash("sha256").update(subject).digest("hex").slice(0, 32)}`;
    const start = new Date(windowStart(nowMs, rule.window_sec));
    const rows = await prisma.$queryRaw<{ count: number }[]>`
      INSERT INTO "RateLimitHit" (id, bucket, window_start, count, updated_at)
      VALUES (${uuidv7()}, ${bucket}, ${start}, 1, now())
      ON CONFLICT (bucket, window_start) DO UPDATE SET count = "RateLimitHit".count + 1, updated_at = now()
      RETURNING count`;
    const count = Number(rows[0]?.count ?? 0);
    if (count <= rule.value) return { ok: true };
    return { ok: false, retry_after_sec: retryAfterSec(nowMs, rule.window_sec), first_block: count === rule.value + 1 };
  } catch (e) {
    console.error(`limitService: rate limit ${name} unavailable, allowing`, e);
    return { ok: true };
  }
}

/** ลบตัวนับที่เก่ากว่า 1 วัน (cron cleanup) */
export async function purgeRateLimitHits(now = new Date()): Promise<number> {
  const r = await prisma.rateLimitHit.deleteMany({ where: { window_start: { lt: new Date(now.getTime() - 86_400_000) } } });
  return r.count;
}

// ---------------------------------------------------------------------------
// หน้า Settings › Limits (Admin / Super Admin เท่านั้น)
// ---------------------------------------------------------------------------
export type LimitResult<T> = { ok: true; data: T } | { ok: false; status: 403 | 404 | 400; message: string };

export function canManageLimits(ctx: SessionContext | null | undefined): ctx is SessionContext {
  return isActiveContext(ctx) && isAdminRole(ctx.role_system);
}

export async function listLimits(ctx: SessionContext | null): Promise<LimitResult<LimitRowDto[]>> {
  if (!canManageLimits(ctx)) return { ok: false, status: 403, message: "Forbidden" };
  const rows = await prisma.appLimit.findMany({ include: { updater: { select: { name_en: true, name_th: true, email: true } } } });
  const byKey = new Map(rows.map((r) => [r.key, r]));
  return {
    ok: true,
    data: LIMIT_DEFS.map((def) => {
      const r = byKey.get(def.key);
      const e = effectiveLimit(def, r);
      return {
        key: def.key,
        kind: def.kind,
        label: def.label,
        description: def.description,
        unit: def.kind === "quota" ? def.unit : null,
        subject: def.kind === "rate" ? def.subject : null,
        value: e.value,
        default: def.default,
        min: def.min,
        max: def.max,
        window_sec: e.window_sec,
        window_default: def.kind === "rate" ? def.window.default : null,
        window_min: def.kind === "rate" ? def.window.min : null,
        window_max: def.kind === "rate" ? def.window.max : null,
        overridden: Boolean(r),
        updated_at: r ? r.updated_at.toISOString() : null,
        updated_by_name: r?.updater ? r.updater.name_en || r.updater.name_th || r.updater.email : null,
      };
    }),
  };
}

const describe = (e: EffectiveLimit) => (e.window_sec == null ? { value: e.value } : { value: e.value, window_sec: e.window_sec });

/** ตั้งค่าใหม่ (ค่าเท่าค่าเริ่มต้น = ลบ override) */
export async function setLimit(
  ctx: SessionContext | null,
  key: string,
  input: { value: number; window_sec?: number | null; reason?: string | null }
): Promise<LimitResult<{ key: string; value: number; window_sec: number | null }>> {
  if (!canManageLimits(ctx)) return { ok: false, status: 403, message: "Forbidden" };
  const def = LIMIT_BY_KEY.get(key);
  if (!def) return { ok: false, status: 404, message: "Unknown limit" };
  const problem = limitInputProblem(def, input.value, input.window_sec);
  if (problem) return { ok: false, status: 400, message: problem };

  const existing = await prisma.appLimit.findUnique({ where: { key } });
  const before = effectiveLimit(def, existing ?? undefined);
  const next = { value: input.value, window_sec: def.kind === "rate" ? (input.window_sec ?? def.window.default) : null };
  if (before.value === next.value && before.window_sec === next.window_sec) {
    return { ok: false, status: 400, message: "Nothing changed" };
  }
  const isDefault = next.value === def.default && (def.kind !== "rate" || next.window_sec === def.window.default);
  if (isDefault) await prisma.appLimit.deleteMany({ where: { key } });
  else
    await prisma.appLimit.upsert({
      where: { key },
      create: { id: uuidv7(), key, value: next.value, window_sec: next.window_sec, updated_by: ctx.id },
      update: { value: next.value, window_sec: next.window_sec, updated_by: ctx.id },
    });
  invalidateLimitCache();
  await audit(ctx, {
    action: "UPDATE LIMIT",
    entity_type: "system",
    entity_id: key,
    label: def.label,
    reason: input.reason?.trim() || null,
    details: { v: 2, before: describe(before), after: describe(next), changed_fields: ["value", ...(def.kind === "rate" ? ["window_sec"] : [])], meta: { key, default: isDefault } },
  });
  return { ok: true, data: { key, ...next } };
}

/** กลับไปใช้ค่าเริ่มต้น */
export async function resetLimit(ctx: SessionContext | null, key: string, reason?: string | null) {
  const def = LIMIT_BY_KEY.get(key);
  if (!def) return canManageLimits(ctx) ? ({ ok: false, status: 404, message: "Unknown limit" } as const) : ({ ok: false, status: 403, message: "Forbidden" } as const);
  return setLimit(ctx, key, { value: def.default, window_sec: def.kind === "rate" ? def.window.default : null, reason });
}
