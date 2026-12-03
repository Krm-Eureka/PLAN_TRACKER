"use client";

import { useEffect, useState } from "react";

/**
 * ช่องค้นหาที่ผูกกับค่าภายนอก (เช่น ?q= ใน URL): พิมพ์ได้ลื่น แล้วส่งค่าเมื่อหยุดพิมพ์
 * ถ้าค่าภายนอกเปลี่ยนเอง (เปิด saved view / ล้างตัวกรอง) ช่องจะเปลี่ยนตาม
 */
export function useDebouncedText(value: string, commit: (next: string) => void, delayMs = 300): [string, (next: string) => void] {
  const [text, setText] = useState(value);
  const [seen, setSeen] = useState(value);
  const [ours, setOurs] = useState(value);

  // ค่าภายนอกเปลี่ยน: ถ้าไม่ใช่ค่าที่เราเพิ่งส่งไป → ให้ช่องตามค่าใหม่
  if (value !== seen) {
    setSeen(value);
    if (value !== ours) setText(value);
  }

  useEffect(() => {
    if (text === value) return;
    const t = setTimeout(() => {
      setOurs(text);
      commit(text);
    }, delayMs);
    return () => clearTimeout(t);
  }, [text, value, commit, delayMs]);

  return [text, setText];
}
