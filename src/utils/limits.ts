import type { LimitDef } from "@/constants/limits";

/** ค่าที่ใช้จริงของกฎหนึ่ง (override ถ้ามี ไม่งั้นค่าเริ่มต้น) */
export type EffectiveLimit = { value: number; window_sec: number | null };

export function defaultOf(def: LimitDef): EffectiveLimit {
  return { value: def.default, window_sec: def.kind === "rate" ? def.window.default : null };
}

/** รวมค่า override กับค่าเริ่มต้น — override ที่หลุดช่วง (เช่น ทะเบียนเปลี่ยน) ถูกบีบให้อยู่ในช่วง */
export function effectiveLimit(def: LimitDef, row: { value: number; window_sec: number | null } | undefined): EffectiveLimit {
  if (!row) return defaultOf(def);
  const value = clamp(row.value, def.min, def.max);
  if (def.kind !== "rate") return { value, window_sec: null };
  return { value, window_sec: clamp(row.window_sec ?? def.window.default, def.window.min, def.window.max) };
}

/** ตรวจค่าที่แอดมินกรอก — คืนข้อความผิด หรือ null เมื่อถูกต้อง */
export function limitInputProblem(def: LimitDef, value: number, windowSec: number | null | undefined): string | null {
  if (!Number.isInteger(value)) return "Enter a whole number";
  if (value < def.min || value > def.max) return `${def.label}: enter ${def.min}–${def.max}`;
  if (def.kind === "rate") {
    const w = windowSec ?? def.window.default;
    if (!Number.isInteger(w) || w < def.window.min || w > def.window.max) {
      return `${def.label}: the period must be ${formatWindow(def.window.min)}–${formatWindow(def.window.max)}`;
    }
  } else if (windowSec != null) {
    return `${def.label} has no time period`;
  }
  return null;
}

/** ต้น window แบบ fixed (ms) — ทุก instance ได้ค่าเดียวกัน */
export function windowStart(nowMs: number, windowSec: number): number {
  const w = windowSec * 1000;
  return Math.floor(nowMs / w) * w;
}

/** อีกกี่วินาทีจะเริ่ม window ใหม่ (อย่างน้อย 1) */
export function retryAfterSec(nowMs: number, windowSec: number): number {
  return Math.max(1, Math.ceil((windowStart(nowMs, windowSec) + windowSec * 1000 - nowMs) / 1000));
}

/** 60 → "1 min", 3600 → "1 h", 5400 → "90 min", 86400 → "24 h" */
export function formatWindow(sec: number): string {
  if (sec % 3600 === 0) return `${sec / 3600} h`;
  if (sec % 60 === 0) return `${sec / 60} min`;
  return `${sec} s`;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, Math.trunc(n)));
}
