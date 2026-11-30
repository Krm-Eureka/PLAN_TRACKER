"use client";

import { useEffect, useId, useState } from "react";
import { api as axios } from "@/lib/axios";
import { buildProjectCode, parseProjectCode } from "@/utils/projectCode";

type Props = {
  /** รหัสเต็ม เช่น 26M030 ("" ถ้ายังกรอกไม่ครบ/ไม่ถูกต้อง) */
  value: string;
  onChange: (code: string) => void;
};

const inputCls =
  "w-full px-3 py-2 border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-colors";

/** กรอกรหัสโปรเจกต์แบบ ปี + ประเภท + เลขที่ (+ เลขย่อย) → 26M030 / 26M030-1 */
export function ProjectCodeInput({ value, onChange }: Props) {
  const listId = useId();
  const initial = parseProjectCode(value);
  const [year, setYear] = useState(initial?.year ?? String(new Date().getFullYear() % 100).padStart(2, "0"));
  const [type, setType] = useState(initial?.type ?? "");
  const [no, setNo] = useState(initial ? String(initial.no) : "");
  const [sub, setSub] = useState(initial?.sub ?? "");
  const [types, setTypes] = useState<string[]>([]);
  const [nextNo, setNextNo] = useState<number | null>(null);

  const code = buildProjectCode(year, type, no, sub);

  // เปลี่ยนส่วนใดส่วนหนึ่ง แล้วแจ้งรหัสเต็มให้ฟอร์มทันที
  const update = (next: { year?: string; type?: string; no?: string; sub?: string }) => {
    const y = next.year ?? year;
    const t = next.type ?? type;
    const n = next.no ?? no;
    const sb = next.sub ?? sub;
    if (next.year !== undefined) setYear(y);
    if (next.type !== undefined) setType(t);
    if (next.no !== undefined) setNo(n);
    if (next.sub !== undefined) setSub(sb);
    onChange(buildProjectCode(y, t, n, sb) || "");
  };

  // ดึงรหัสประเภทที่เคยใช้ + เลขถัดไปของ ปี+ประเภท
  useEffect(() => {
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const res = await axios.get("/api/projects/next-code", { params: { year, type } });
        if (cancelled || res.data?.status !== "success") return;
        setTypes(res.data.data.types || []);
        setNextNo(res.data.data.next ?? null);
      } catch {
        /* ไม่มีคำแนะนำก็ยังกรอกเองได้ */
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [year, type]);

  const partial = Boolean(type || no) && !code;

  return (
    <div>
      <div className="grid grid-cols-[60px_1fr_1fr_80px] gap-2">
        <div>
          <span className="block text-[11px] text-slate-500 mb-0.5">Year</span>
          <input
            aria-label="Year (2 digits)"
            inputMode="numeric"
            maxLength={2}
            value={year}
            onChange={(e) => update({ year: e.target.value.replace(/\D/g, "").slice(0, 2) })}
            className={`${inputCls} text-center`}
          />
        </div>
        <div>
          <span className="block text-[11px] text-slate-500 mb-0.5">Type</span>
          <input
            aria-label="Type code (letters)"
            list={listId}
            maxLength={4}
            value={type}
            placeholder="M, LA, IN"
            onChange={(e) => update({ type: e.target.value.replace(/[^A-Za-z]/g, "").toUpperCase().slice(0, 4) })}
            className={`${inputCls} uppercase`}
          />
          <datalist id={listId}>
            {types.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
        </div>
        <div>
          <span className="block text-[11px] text-slate-500 mb-0.5">Number</span>
          <input
            aria-label="Number"
            inputMode="numeric"
            maxLength={5}
            value={no}
            placeholder={nextNo ? String(nextNo) : "30"}
            onChange={(e) => update({ no: e.target.value.replace(/\D/g, "").slice(0, 5) })}
            className={inputCls}
          />
        </div>
        <div>
          <span className="block text-[11px] text-slate-500 mb-0.5">Sub</span>
          <input
            aria-label="Sub-number (optional)"
            inputMode="decimal"
            maxLength={7}
            value={sub}
            placeholder="None"
            onChange={(e) => update({ sub: e.target.value.replace(/[^\d.]/g, "").slice(0, 7) })}
            className={inputCls}
          />
        </div>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
        <span className="text-slate-500">Code:</span>
        <span className={`font-mono font-semibold ${code ? "text-emerald-700" : "text-slate-300"}`}>
          {code || `${year || "YY"}${type || "X"}000${sub ? `-${sub}` : ""}`}
        </span>
        {nextNo && type && String(nextNo) !== String(Number(no)) && (
          <button
            type="button"
            onClick={() => update({ no: String(nextNo) })}
            className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-emerald-700 hover:bg-emerald-100"
          >
            Use next number {buildProjectCode(year, type, nextNo, sub)}
          </button>
        )}
        {partial && <span className="text-amber-600">Enter a 2-digit year, letters for the type, and numbers for the number and sub-number (e.g. 1 or 1.2)</span>}
      </div>
    </div>
  );
}
