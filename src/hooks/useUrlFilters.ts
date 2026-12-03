"use client";

import { useCallback, useMemo } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

/**
 * เก็บค่าตัวกรองไว้ใน URL (?from=...&actor=...) — แชร์ลิงก์/รีเฟรชแล้วได้มุมมองเดิม
 * คีย์อื่นใน URL ที่ไม่อยู่ใน keys ไม่ถูกแตะ; ค่าว่างถูกลบออกจาก URL
 * shallow = เปลี่ยน URL ด้วย history.replaceState (ไม่โหลดข้อมูลจาก server ใหม่) — ใช้กับตัวกรองที่กรองฝั่งเบราว์เซอร์
 */
export function useUrlFilters<K extends string>(
  keys: readonly K[],
  options: { shallow?: boolean } = {}
): [Record<K, string>, (next: Partial<Record<K, string>>) => void] {
  const shallow = !!options.shallow;
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const keyList = keys.join("|");

  const values = useMemo(() => {
    const out = {} as Record<K, string>;
    for (const k of keyList.split("|") as K[]) out[k] = sp.get(k) ?? "";
    return out;
  }, [sp, keyList]);

  const setValues = useCallback(
    (next: Partial<Record<K, string>>) => {
      // อ่าน URL ล่าสุดจาก window.location (ไม่ใช่ค่าจาก render ก่อนหน้า) — กดตัวกรองติดกันเร็วๆ จะไม่ทับกันเอง
      const p = new URLSearchParams(window.location.search);
      for (const [k, v] of Object.entries(next) as [K, string | undefined][]) {
        if (v) p.set(k, v);
        else p.delete(k);
      }
      const qs = p.toString();
      const href = qs ? `${pathname}?${qs}` : pathname;
      if (shallow) window.history.replaceState(window.history.state, "", href);
      else router.replace(href, { scroll: false });
    },
    [router, pathname, shallow]
  );

  return [values, setValues];
}
