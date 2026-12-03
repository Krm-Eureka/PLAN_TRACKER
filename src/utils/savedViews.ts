import {
  SAVED_VIEW_CONFIG,
  SAVED_VIEW_NONE,
  SAVED_VIEW_PARAM,
  SAVED_VIEW_VALUE_MAX,
  type SavedViewPage,
} from "@/constants/savedViews";

/**
 * Saved Views — จัดการ query ใน URL (pure)
 *  - เก็บเฉพาะ key ที่หน้านั้นอนุญาต, ตัดค่าว่าง/ยาวเกิน, เรียง key ให้คงที่ → เทียบกันได้ตรงๆ
 */

type QueryInput = string | URLSearchParams | Record<string, string | string[] | undefined | null>;

function toParams(input: QueryInput): URLSearchParams {
  if (input instanceof URLSearchParams) return input;
  if (typeof input === "string") return new URLSearchParams(input.startsWith("?") ? input.slice(1) : input);
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(input)) {
    if (Array.isArray(v)) v.forEach((x) => p.append(k, x));
    else if (v != null) p.set(k, v);
  }
  return p;
}

/** query ที่ใช้บันทึก/เทียบ: เฉพาะ key ที่อนุญาต ค่าแรกของแต่ละ key เรียงตามชื่อ key */
export function canonicalViewQuery(page: SavedViewPage, input: QueryInput): string {
  const src = toParams(input);
  const out = new URLSearchParams();
  for (const key of [...SAVED_VIEW_CONFIG[page].keys].sort()) {
    const v = src.get(key)?.trim();
    if (v && v.length <= SAVED_VIEW_VALUE_MAX) out.set(key, v);
  }
  return out.toString();
}

/** URL มีตัวกรองของหน้านี้อยู่ไหม (ไม่มี = ใช้ view เริ่มต้นได้) */
export function hasViewFilters(page: SavedViewPage, input: QueryInput): boolean {
  return canonicalViewQuery(page, input) !== "";
}

/** view ที่ระบุใน URL (?sv=) — "none" = ผู้ใช้ล้างตัวกรองเอง */
export function selectedViewParam(input: QueryInput): string | null {
  const v = toParams(input).get(SAVED_VIEW_PARAM);
  return v ? v : null;
}

/** ควรเปลี่ยนไปใช้ view เริ่มต้นไหม: ไม่มีตัวกรองและไม่มี ?sv= */
export function shouldApplyDefault(page: SavedViewPage, input: QueryInput): boolean {
  return !hasViewFilters(page, input) && selectedViewParam(input) === null;
}

/** ลิงก์เปิด view: path ของหน้า + query ของ view + ?sv=<id> */
export function savedViewHref(page: SavedViewPage, view: { id: string; query: string }): string {
  const p = new URLSearchParams(canonicalViewQuery(page, view.query));
  p.set(SAVED_VIEW_PARAM, view.id);
  return `${SAVED_VIEW_CONFIG[page].path}?${p.toString()}`;
}

/** ลิงก์ล้างตัวกรอง (ไม่ให้เด้งกลับไป view เริ่มต้น) */
export function clearedViewHref(page: SavedViewPage): string {
  return `${SAVED_VIEW_CONFIG[page].path}?${SAVED_VIEW_PARAM}=${SAVED_VIEW_NONE}`;
}

/**
 * view ที่กำลังใช้: ตาม ?sv= ก่อน ไม่งั้นหา view ที่ query ตรงกับตัวกรองตอนนี้
 * modified = เลือก view ไว้แต่ตัวกรองถูกเปลี่ยนไปจากที่บันทึก
 */
export function activeSavedView<V extends { id: string; query: string }>(
  page: SavedViewPage,
  views: readonly V[],
  input: QueryInput
): { view: V | null; modified: boolean } {
  const current = canonicalViewQuery(page, input);
  const sv = selectedViewParam(input);
  const picked = sv && sv !== SAVED_VIEW_NONE ? views.find((v) => v.id === sv) : undefined;
  if (picked) return { view: picked, modified: canonicalViewQuery(page, picked.query) !== current };
  if (!current) return { view: null, modified: false };
  return { view: views.find((v) => canonicalViewQuery(page, v.query) === current) ?? null, modified: false };
}
