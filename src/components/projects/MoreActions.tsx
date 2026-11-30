"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * ปุ่ม "เพิ่มเติม" รวมคำสั่งที่ใช้ไม่บ่อย (export / email / เลื่อนแผน / ลบ)
 * เนื้อหาถูก render ค้างไว้ (แค่ซ่อน) เพื่อให้ modal ของแต่ละปุ่มไม่หายตอนเมนูปิด
 * ใส่ data-keep-open ให้ส่วนที่ต้องเปิดเมนูค้างไว้ (เช่น dropdown ย่อย)
 */
export function MoreActions({ children, label = "เพิ่มเติม" }: { children: ReactNode; label?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="gap-1.5"
      >
        <MoreHorizontal className="h-4 w-4" />
        {label}
      </Button>
      <div
        role="menu"
        onClick={(e) => {
          if (!(e.target as Element).closest("[data-keep-open]")) setOpen(false);
        }}
        className={`${open ? "flex" : "hidden"} absolute right-0 z-40 mt-2 w-64 flex-col items-stretch gap-1.5 rounded-lg border border-slate-200 bg-white p-2 shadow-lg [&_button]:w-full [&_button]:justify-start`}
      >
        {children}
      </div>
    </div>
  );
}
