"use client";

import { useCallback, useMemo } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

/**
 * เก็บค่าตัวกรองไว้ใน URL (?from=...&actor=...) — แชร์ลิงก์/รีเฟรชแล้วได้มุมมองเดิม
 * คีย์อื่นใน URL ที่ไม่อยู่ใน keys ไม่ถูกแตะ; ค่าว่างถูกลบออกจาก URL
 */
export function useUrlFilters<K extends string>(keys: readonly K[]): [Record<K, string>, (next: Partial<Record<K, string>>) => void] {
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
      const p = new URLSearchParams(sp.toString());
      for (const [k, v] of Object.entries(next) as [K, string | undefined][]) {
        if (v) p.set(k, v);
        else p.delete(k);
      }
      const qs = p.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [router, pathname, sp]
  );

  return [values, setValues];
}
