"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";

const START_EVENT = "app:nav-start";

/** เรียกก่อน router.push() เพื่อให้แถบโหลดด้านบนขึ้น (ลิงก์ปกติจับให้อัตโนมัติ) */
export function startNavProgress() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(START_EVENT));
}

function Bar() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const key = `${pathname}?${searchParams.toString()}`;
  const keyRef = useRef(key);
  // จำ URL ตอนเริ่มกด — แถบแสดงจนกว่า URL จะเปลี่ยน (หรือครบ 15 วิ)
  const [pendingFrom, setPendingFrom] = useState<string | null>(null);

  useEffect(() => {
    keyRef.current = key;
  }, [key]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const start = () => {
      setPendingFrom(keyRef.current);
      clearTimeout(timer);
      timer = setTimeout(() => setPendingFrom(null), 15000);
    };
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a");
      if (!a || !a.href || a.target === "_blank" || a.hasAttribute("download")) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      const next = `${url.pathname}?${url.searchParams.toString()}`;
      if (next === keyRef.current) return; // ลิงก์ไปหน้าเดิม / แค่ #anchor
      start();
    };
    document.addEventListener("click", onClick, true);
    window.addEventListener(START_EVENT, start);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("click", onClick, true);
      window.removeEventListener(START_EVENT, start);
    };
  }, []);

  const active = pendingFrom !== null && pendingFrom === key;
  if (!active) return null;
  return (
    <div
      role="progressbar"
      aria-label="กำลังโหลด"
      className="pointer-events-none fixed inset-x-0 top-0 z-[100] h-0.5 overflow-hidden bg-emerald-100/60"
    >
      <div className="nav-progress-bar h-full bg-emerald-500" />
      <style>{`
        .nav-progress-bar { width: 0; opacity: 0; animation: navProgress 8s cubic-bezier(.1,.7,.3,1) 120ms forwards; }
        @keyframes navProgress { 0% { width: 0; opacity: 1 } 15% { width: 45% } 100% { width: 92%; opacity: 1 } }
        @media (prefers-reduced-motion: reduce) { .nav-progress-bar { animation: none; width: 100%; opacity: 1 } }
      `}</style>
    </div>
  );
}

/** แถบโหลดบางๆ ด้านบนจอ ระหว่างเปลี่ยนหน้า/เปลี่ยนตัวกรอง */
export function NavigationProgress() {
  return (
    <Suspense fallback={null}>
      <Bar />
    </Suspense>
  );
}
