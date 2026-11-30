"use client";

import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { api as axios } from "@/lib/axios";

type Changed = { project_code: string | null; from: string; to: string };

export function ResyncProjectStatusButton() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [changed, setChanged] = useState<Changed[]>([]);

  const run = async () => {
    if (!confirm("คำนวณสถานะทุกโปรเจกต์ใหม่จาก task? (On Hold / Cancelled จะไม่ถูกเปลี่ยน)")) return;
    setBusy(true);
    setResult(null);
    try {
      const res = await axios.post("/api/projects/resync-status");
      const data = res.data?.data;
      setChanged(data?.changed || []);
      setResult(`ตรวจ ${data?.checked ?? 0} โปรเจกต์ เปลี่ยน ${data?.changed?.length ?? 0} รายการ`);
    } catch {
      setResult("ไม่สำเร็จ ลองใหม่อีกครั้ง");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={run}
        disabled={busy}
        className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
      >
        <RefreshCw className={`h-4 w-4 ${busy ? "animate-spin" : ""}`} />
        คำนวณสถานะโปรเจกต์ใหม่จาก task
      </button>
      {result && <p className="text-sm text-slate-600">{result}</p>}
      {changed.length > 0 && (
        <ul className="max-h-48 overflow-y-auto text-xs text-slate-500">
          {changed.map((c, i) => (
            <li key={i}>
              {c.project_code || "-"}: {c.from || "-"} → <span className="font-medium text-slate-700">{c.to}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
