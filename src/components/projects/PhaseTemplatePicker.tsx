"use client";

import { PROJECT_PHASES, type ProjectPhaseCode } from "@/constants/projectPhases";

type Props = {
  value: ProjectPhaseCode[];
  onChange: (codes: ProjectPhaseCode[]) => void;
};

/** ติ๊กเลือกขั้นงานมาตรฐานที่จะสร้างเป็น task ตอนสร้างโปรเจกต์ */
export function PhaseTemplatePicker({ value, onChange }: Props) {
  const toggle = (code: ProjectPhaseCode) =>
    onChange(value.includes(code) ? value.filter((c) => c !== code) : [...value, code]);

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-xs text-slate-600">
          สร้าง task ขั้นงานมาตรฐาน {value.length} ขั้น (กำหนดวันที่ทีหลังได้)
        </span>
        <span className="flex gap-2 text-xs">
          <button type="button" className="text-emerald-700 hover:underline" onClick={() => onChange(PROJECT_PHASES.map((p) => p.code))}>
            เลือกทั้งหมด
          </button>
          <button type="button" className="text-slate-500 hover:underline" onClick={() => onChange([])}>
            ไม่ใช้ template
          </button>
        </span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {PROJECT_PHASES.map((p) => {
          const on = value.includes(p.code);
          return (
            <label
              key={p.code}
              title={p.label}
              className={`cursor-pointer select-none rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                on ? "border-emerald-300 bg-emerald-100 text-emerald-800" : "border-slate-200 bg-white text-slate-500"
              }`}
            >
              <input type="checkbox" className="sr-only" checked={on} onChange={() => toggle(p.code)} />
              {p.code} <span className="font-normal">{p.label}</span>
            </label>
          );
        })}
      </div>
    </div>
  );
}
