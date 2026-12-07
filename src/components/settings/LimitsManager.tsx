"use client";

import { useCallback, useEffect, useState } from "react";
import { Gauge, RotateCcw, Save } from "lucide-react";
import { api as axios } from "@/lib/axios";
import { showToast } from "@/utils/toast";
import { apiErrorMessage } from "@/utils/apiErrorMessage";
import { formatWindow } from "@/utils/limits";
import type { LimitRowDto, RateSubject } from "@/constants/limits";

const SUBJECT_LABEL: Record<RateSubject, string> = {
  user: "per person",
  ip: "per IP address",
  line: "per LINE account",
};

const inputCls =
  "h-8 w-24 rounded-md border border-slate-200 bg-white px-2 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500";

/** แท็บ Limits — เฉพาะ Admin / Super Admin (API ตรวจซ้ำและตอบ 403 ให้คนอื่น) */
export function LimitsManager() {
  const [rows, setRows] = useState<LimitRowDto[] | null>(null);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    setError(false);
    try {
      const res = await axios.get("/api/admin/limits");
      setRows(res.data.limits || []);
    } catch {
      setError(true);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  if (error) {
    return (
      <div className="flex items-center gap-3 text-sm text-slate-600">
        Could not load limits.
        <button type="button" onClick={load} className="rounded-md border border-slate-200 px-2 py-1 text-xs hover:bg-slate-50">
          Retry
        </button>
      </div>
    );
  }
  if (!rows) return <p className="text-sm text-slate-500">Loading…</p>;

  const rates = rows.filter((r) => r.kind === "rate");
  const quotas = rows.filter((r) => r.kind === "quota");

  return (
    <div className="space-y-6">
      <p className="text-xs text-slate-500">
        Changes take effect within about a minute. Every change is recorded in the activity log.
      </p>
      <LimitGroup title="Rate limits" hint="How many times something can be done within a period" rows={rates} onSaved={load} />
      <LimitGroup title="Quotas" hint="Size and count caps" rows={quotas} onSaved={load} />
    </div>
  );
}

function LimitGroup({ title, hint, rows, onSaved }: { title: string; hint: string; rows: LimitRowDto[]; onSaved: () => void }) {
  return (
    <section className="space-y-2">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-800">
        <Gauge className="h-4 w-4 text-emerald-600" /> {title}
        <span className="font-normal text-xs text-slate-500">{hint}</span>
      </h3>
      <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
        {rows.map((r) => (
          <LimitRow key={r.key} row={r} onSaved={onSaved} />
        ))}
      </div>
    </section>
  );
}

function LimitRow({ row, onSaved }: { row: LimitRowDto; onSaved: () => void }) {
  const isRate = row.kind === "rate";
  const [value, setValue] = useState(String(row.value));
  const [minutes, setMinutes] = useState(row.window_sec != null ? String(row.window_sec / 60) : "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  // โหลดใหม่หลังบันทึก → รีเซ็ตช่องกรอกตามค่าจริง
  useEffect(() => {
    setValue(String(row.value));
    setMinutes(row.window_sec != null ? String(row.window_sec / 60) : "");
  }, [row.value, row.window_sec]);

  const numValue = Number(value);
  const windowSec = isRate ? Math.round(Number(minutes) * 60) : null;
  const dirty = numValue !== row.value || (isRate && windowSec !== row.window_sec);
  const valueOk = value.trim() !== "" && Number.isInteger(numValue) && numValue >= row.min && numValue <= row.max;
  const windowOk =
    !isRate ||
    (minutes.trim() !== "" && Number.isInteger(windowSec) && windowSec! >= (row.window_min ?? 60) && windowSec! <= (row.window_max ?? 86400));

  const save = async () => {
    if (busy || !dirty || !valueOk || !windowOk) return;
    setBusy(true);
    try {
      await axios.put(`/api/admin/limits/${encodeURIComponent(row.key)}`, {
        value: numValue,
        window_sec: isRate ? windowSec : null,
        reason: reason.trim() || null,
      });
      showToast.success(`${row.label} updated`);
      setReason("");
      onSaved();
    } catch (e) {
      showToast.error(apiErrorMessage(e, "Could not update the limit"));
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    if (busy || !row.overridden) return;
    setBusy(true);
    try {
      await axios.delete(`/api/admin/limits/${encodeURIComponent(row.key)}`, { data: { reason: reason.trim() || null } });
      showToast.success(`${row.label} reset to default`);
      setReason("");
      onSaved();
    } catch (e) {
      showToast.error(apiErrorMessage(e, "Could not reset the limit"));
    } finally {
      setBusy(false);
    }
  };

  const defaultText = isRate
    ? `${row.default} per ${formatWindow(row.window_default ?? 60)}`
    : `${row.default} ${row.unit ?? ""}`.trim();

  return (
    <div className="flex flex-wrap items-start gap-x-4 gap-y-2 p-3" data-testid={`limit-${row.key}`}>
      <div className="min-w-[220px] flex-1">
        <div className="flex items-center gap-2 text-sm font-medium text-slate-800">
          {row.label}
          {row.overridden && (
            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-700">Changed</span>
          )}
        </div>
        <p className="text-xs text-slate-500">
          {row.description}
          {isRate && row.subject ? ` · ${SUBJECT_LABEL[row.subject]}` : ""}
        </p>
        <p className="mt-0.5 text-[11px] text-slate-400">
          Default {defaultText} · allowed {row.min}–{row.max}
          {isRate && row.window_min != null && row.window_max != null
            ? `, period ${formatWindow(row.window_min)}–${formatWindow(row.window_max)}`
            : ""}
          {row.overridden && row.updated_at
            ? ` · changed ${new Date(row.updated_at).toLocaleString()}${row.updated_by_name ? ` by ${row.updated_by_name}` : ""}`
            : ""}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
        <input
          type="number"
          inputMode="numeric"
          aria-label={`${row.label} value`}
          className={`${inputCls} ${valueOk ? "" : "border-red-300"}`}
          min={row.min}
          max={row.max}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        {isRate ? (
          <>
            <span>per</span>
            <input
              type="number"
              inputMode="numeric"
              aria-label={`${row.label} period in minutes`}
              className={`${inputCls} w-20 ${windowOk ? "" : "border-red-300"}`}
              min={(row.window_min ?? 60) / 60}
              max={(row.window_max ?? 86400) / 60}
              value={minutes}
              onChange={(e) => setMinutes(e.target.value)}
            />
            <span>min</span>
          </>
        ) : (
          <span>{row.unit}</span>
        )}
        <input
          type="text"
          aria-label={`${row.label} reason`}
          placeholder="Reason (optional)"
          maxLength={500}
          className={`${inputCls} w-40`}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <button
          type="button"
          onClick={save}
          disabled={busy || !dirty || !valueOk || !windowOk}
          className="inline-flex h-8 items-center gap-1 rounded-md bg-emerald-600 px-2.5 font-medium text-white hover:bg-emerald-700 disabled:opacity-40"
        >
          <Save className="h-3.5 w-3.5" /> Save
        </button>
        <button
          type="button"
          onClick={reset}
          disabled={busy || !row.overridden}
          title="Reset to default"
          className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 px-2.5 font-medium hover:bg-slate-50 disabled:opacity-40"
        >
          <RotateCcw className="h-3.5 w-3.5" /> Default
        </button>
      </div>
    </div>
  );
}
