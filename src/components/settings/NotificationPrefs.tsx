"use client";

import { useState } from "react";
import { api as axios } from "@/lib/axios";
import { showToast } from "@/utils/toast";

/** ตั้งค่ารับสรุปปัญหารายวัน 19:00 น. (อีเมล / LINE) */
export function NotificationPrefs({
  initial,
  lineLinked,
}: {
  initial: { digest_email: boolean; digest_line: boolean };
  lineLinked: boolean;
}) {
  const [prefs, setPrefs] = useState(initial);

  const toggle = async (key: "digest_email" | "digest_line") => {
    const next = { ...prefs, [key]: !prefs[key] };
    setPrefs(next);
    try {
      await axios.patch("/api/me/notifications", { [key]: next[key] });
    } catch {
      setPrefs(prefs);
      showToast.error("บันทึกไม่สำเร็จ");
    }
  };


  return (
    <div className="divide-y divide-slate-100">
      <p className="pb-2 text-xs text-amber-600">
        การส่งอีเมล/LINE ยังไม่เปิดใช้งาน (รออนุมัติ) — ตั้งค่าไว้ล่วงหน้าได้ ตอนนี้แจ้งเตือนเฉพาะในกระดิ่งของเว็บ
      </p>
      <PrefRow
        label="อีเมลสรุปปัญหารายวัน"
        hint="19:00 น. เฉพาะวันที่มีปัญหาใหม่หรือค้างในโปรเจกต์ที่คุณดูแล"
        checked={prefs.digest_email}
        onToggle={() => toggle("digest_email")}
      />
      <PrefRow
        label="สรุปปัญหาทาง LINE"
        hint={lineLinked ? "วันละ 1 ข้อความ พร้อมอีเมล" : "เชื่อมต่อ LINE ก่อนจึงจะเปิดได้"}
        checked={prefs.digest_line && lineLinked}
        disabled={!lineLinked}
        onToggle={() => toggle("digest_line")}
      />
    </div>
  );
}

function PrefRow({
  label,
  hint,
  checked,
  disabled,
  onToggle,
}: {
  label: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  onToggle: () => void;
}) {
  return (
    <label className={`flex items-start justify-between gap-3 py-2 ${disabled ? "opacity-50" : "cursor-pointer"}`}>
      <span>
        <span className="block text-sm text-slate-700">{label}</span>
        <span className="block text-xs text-slate-400">{hint}</span>
      </span>
      <input type="checkbox" className="mt-1 h-4 w-4 accent-emerald-600" checked={checked} disabled={disabled} onChange={onToggle} />
    </label>
  );
}
