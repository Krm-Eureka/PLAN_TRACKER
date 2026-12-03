"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Flag, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { RequiredHint, RequiredMark } from "@/components/ui/RequiredMark";
import { api } from "@/lib/axios";
import { showToast } from "@/utils/toast";
import { apiErrorMessage } from "@/utils/apiErrorMessage";
import { formatDateDDMMYYYY, formatDateTime } from "@/utils/date";
import { formatVarianceDays, projectFinishVariance } from "@/utils/baseline";
import { BASELINE_REASON_MAX, BASELINE_REASON_MIN } from "@/constants/baseline";
import { useEscapeToClose } from "@/hooks/useEscapeToClose";
import { useBaselineHistory } from "@/hooks/useBaselineHistory";

type BaselineProject = {
  id?: string;
  project_code?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  baseline_version?: number | null;
  baseline_start_date?: string | null;
  baseline_end_date?: string | null;
};

/**
 * Baseline (เฟส 5) ที่หัวหน้าโปรเจกต์: บอกเวอร์ชัน + วันจบช้ากว่า baseline กี่วัน
 * กดแล้วเปิดหน้าต่าง: บันทึก baseline (คนที่แก้โปรเจกต์ได้) + ประวัติทุกเวอร์ชัน (ทุกคนที่เห็นโปรเจกต์)
 */
export function ProjectBaselineControl({ project, canEdit }: { project: BaselineProject; canEdit: boolean }) {
  const [open, setOpen] = useState(false);
  const version = project.baseline_version || 0;
  if (!version && !canEdit) return null;

  const variance = projectFinishVariance(project);
  const behind = (variance ?? 0) > 0;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-testid="baseline-chip"
        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors ${
          !version
            ? "border-dashed border-slate-300 text-slate-500 hover:bg-slate-50"
            : behind
              ? "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
              : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
        }`}
        title={version ? "Baseline details and history" : "Save the current plan as the baseline"}
      >
        <Flag className="h-3.5 w-3.5" />
        {version ? (
          <>
            Baseline v{version}
            {variance !== null && <span className="tabular-nums">· Finish {formatVarianceDays(variance)}</span>}
          </>
        ) : (
          "No baseline"
        )}
      </button>
      {open && <BaselineDialog project={project} canEdit={canEdit} onClose={() => setOpen(false)} />}
    </>
  );
}

function BaselineDialog({ project, canEdit, onClose }: { project: BaselineProject; canEdit: boolean; onClose: () => void }) {
  const router = useRouter();
  const key = String(project.id || project.project_code || "");
  const [reload, setReload] = useState(0);
  const { summary, error, loading } = useBaselineHistory(key, reload);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  useEscapeToClose(true, onClose);

  const version = summary?.version ?? project.baseline_version ?? 0;
  const rebaseline = version > 0;
  const reasonMissing = rebaseline && reason.trim().length < BASELINE_REASON_MIN;

  const save = async () => {
    if (reasonMissing) return;
    setSaving(true);
    try {
      const { data } = await api.post<{ version: number; task_count: number }>(`/api/projects/${encodeURIComponent(key)}/baseline`, {
        reason: reason.trim() || null,
      });
      showToast.success(`Saved baseline v${data.version} (${data.task_count} tasks)`);
      setReason("");
      setReload((n) => n + 1);
      router.refresh();
    } catch (e) {
      showToast.error(apiErrorMessage(e, "Could not save the baseline"));
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-2 sm:p-6" role="dialog" aria-modal="true" aria-label="Project baseline">
      <div className="w-full max-w-2xl rounded-xl bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <h2 className="text-base font-semibold text-slate-900">Project baseline</h2>
          <button type="button" onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 p-4 text-sm">
          <p className="text-slate-600">
            A baseline is the agreed plan. It keeps today&apos;s project and task dates so the Gantt chart can show how far the schedule has moved.
            Rescheduling or editing tasks never changes it.
          </p>

          {canEdit && (
            <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-slate-700">
                Current plan: <strong className="tabular-nums">{formatDateDDMMYYYY(project.start_date) || "—"} – {formatDateDDMMYYYY(project.end_date) || "—"}</strong>
              </p>
              {rebaseline && (
                <label className="block text-xs text-slate-600">
                  Reason for re-baselining
                  <RequiredMark />
                  <textarea
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    maxLength={BASELINE_REASON_MAX}
                    rows={2}
                    placeholder="e.g. Customer moved the FAT date"
                    className="mt-1 w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                    aria-label="Reason for re-baselining"
                  />
                </label>
              )}
              <div className="flex flex-wrap items-center gap-3">
                <Button type="button" size="sm" onClick={save} disabled={saving || reasonMissing || loading}>
                  {saving ? "Saving…" : rebaseline ? `Re-baseline (v${version + 1})` : "Save baseline"}
                </Button>
                <RequiredHint show={reasonMissing} />
              </div>
            </div>
          )}

          {error && <p className="text-rose-600">{error}</p>}
          {loading && <p className="text-slate-400">Loading…</p>}
          {summary && (
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full text-xs" data-testid="baseline-history">
                <thead className="bg-slate-50 text-left text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Version</th>
                    <th className="px-3 py-2">Plan</th>
                    <th className="px-3 py-2">Tasks</th>
                    <th className="px-3 py-2">Reason</th>
                    <th className="px-3 py-2">Saved</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {summary.history.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-3 py-4 text-center text-slate-400">
                        No baseline yet
                      </td>
                    </tr>
                  )}
                  {summary.history.map((v) => (
                    <tr key={v.version}>
                      <td className="px-3 py-1.5 font-medium text-slate-700">v{v.version}</td>
                      <td className="px-3 py-1.5 tabular-nums text-slate-600">
                        {formatDateDDMMYYYY(v.start_date) || "—"} – {formatDateDDMMYYYY(v.end_date) || "—"}
                      </td>
                      <td className="px-3 py-1.5 tabular-nums text-slate-600">{v.task_count}</td>
                      <td className="px-3 py-1.5 text-slate-600">{v.reason || "—"}</td>
                      <td className="px-3 py-1.5 text-slate-500">
                        {formatDateTime(v.created_at)}
                        {v.set_by_name && <span className="block">{v.set_by_name}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
