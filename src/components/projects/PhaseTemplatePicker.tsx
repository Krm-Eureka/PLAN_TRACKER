"use client";

import { PHASE_GROUPS, PROJECT_PHASES, type ProjectPhaseCode } from "@/constants/projectPhases";

type Props = {
  value: ProjectPhaseCode[];
  onChange: (codes: ProjectPhaseCode[]) => void;
};

/**
 * ติ๊กเลือกขั้นงานมาตรฐานที่จะสร้างเป็น task ตอนสร้างโปรเจกต์
 * แสดงแค่ตัวย่อ แยกสีตามกลุ่ม — ชี้ (หรือ focus) เพื่อดูชื่อเต็มและความหมาย
 */
export function PhaseTemplatePicker({ value, onChange }: Props) {
  const toggle = (code: ProjectPhaseCode) =>
    onChange(value.includes(code) ? value.filter((c) => c !== code) : [...value, code]);

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-xs text-slate-600">
          สร้าง task ขั้นงานมาตรฐาน {value.length}/{PROJECT_PHASES.length} ขั้น (กำหนดวันที่ทีหลังได้)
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
          const g = PHASE_GROUPS[p.group];
          const tipId = `phase-tip-${p.code}`;
          return (
            <label
              key={p.code}
              aria-describedby={tipId}
              className={`group relative w-10 cursor-pointer select-none rounded-md border py-1 text-center font-mono text-xs font-semibold transition focus-within:ring-2 focus-within:ring-emerald-400 ${
                on ? g.chip : "border-dashed border-slate-300 bg-white text-slate-400 line-through decoration-slate-300"
              }`}
            >
              <input type="checkbox" className="sr-only" checked={on} onChange={() => toggle(p.code)} />
              {p.code}
              <span
                id={tipId}
                role="tooltip"
                className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-1.5 hidden w-56 -translate-x-1/2 rounded-md bg-slate-900 px-2.5 py-1.5 text-left font-sans text-[11px] font-normal leading-snug text-white no-underline shadow-lg group-hover:block group-focus-within:block"
              >
                <span className="flex items-center gap-1.5 font-semibold">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${g.dot}`} />
                  {p.code} · {p.label}
                </span>
                <span className="mt-0.5 block text-slate-300">{p.meaning}</span>
                <span className="mt-0.5 block text-slate-400">กลุ่ม: {g.label}{on ? "" : " · ไม่สร้าง"}</span>
              </span>
            </label>
          );
        })}
      </div>

      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-500">
        {Object.values(PHASE_GROUPS).map((g) => (
          <span key={g.label} className="inline-flex items-center gap-1">
            <span className={`h-2 w-2 rounded-full ${g.dot}`} />
            {g.label}
          </span>
        ))}
      </div>
    </div>
  );
}
