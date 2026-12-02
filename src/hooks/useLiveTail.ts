"use client";

import { useEffect, useLayoutEffect, useRef } from "react";

export type TailResponse<T> = { data: T[]; cursor: string; truncated: boolean };

/**
 * ดึงรายการใหม่เป็นระยะ (polling) — ใช้กับ Live tail ของ Audit Trail
 *  - ยิงเฉพาะตอนแท็บเปิดอยู่ (document.visibilityState = "visible") เพื่อประหยัดโควตา Vercel
 *  - กลับมาที่แท็บ → ดึงทันทีหนึ่งรอบ
 *  - ไม่ยิงซ้อน: รอบก่อนยังไม่เสร็จจะข้ามรอบนี้
 * fetchSince(cursor) คืนข้อมูลที่ใหม่กว่า cursor; onRows ได้รับแถวใหม่ (ใหม่ → เก่า) และ truncated
 */
export function useLiveTail<T>(opts: {
  enabled: boolean;
  cursor: string | null;
  intervalMs: number;
  fetchSince: (cursor: string) => Promise<TailResponse<T>>;
  onRows: (rows: T[], truncated: boolean) => void;
  onError?: (e: unknown) => void;
}) {
  const { enabled, intervalMs } = opts;
  const cursorRef = useRef(opts.cursor);
  const fnRef = useRef(opts);
  useLayoutEffect(() => {
    fnRef.current = opts;
  });
  // cursor ใหม่จากภายนอก (เช่น โหลดรายการใหม่ตามตัวกรอง) แทนที่ของเดิม
  useEffect(() => {
    cursorRef.current = opts.cursor;
  }, [opts.cursor]);

  useEffect(() => {
    if (!enabled) return;
    let busy = false;
    let stopped = false;

    const tick = async () => {
      if (busy || stopped || !cursorRef.current) return;
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      busy = true;
      try {
        const res = await fnRef.current.fetchSince(cursorRef.current);
        if (stopped) return;
        cursorRef.current = res.cursor;
        if (res.data.length || res.truncated) fnRef.current.onRows(res.data, res.truncated);
      } catch (e) {
        if (!stopped) fnRef.current.onError?.(e);
      } finally {
        busy = false;
      }
    };

    const id = setInterval(tick, intervalMs);
    const onVisible = () => {
      if (document.visibilityState === "visible") void tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled, intervalMs]);
}
