"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useEscapeToClose } from "@/hooks/useEscapeToClose";
import { formatAuditValue } from "@/components/shared/DiffViewer";
import { ORG_REASON_MAX } from "@/constants/org";
import type { OrgChange } from "@/utils/orgChanges";

/** กลุ่มสรุปด้านบน (ผังบุคลากร) */
const SUMMARY: { kind: OrgChange["kind"]; label: (n: number) => string }[] = [
  { kind: "rank_changed", label: (n) => `${n} rank change${n === 1 ? "" : "s"}` },
  { kind: "supervisor_changed", label: (n) => `${n} reporting line change${n === 1 ? "" : "s"}` },
  { kind: "supervisor_cleared", label: (n) => `${n} supervisor${n === 1 ? "" : "s"} cleared by a department move` },
  { kind: "person_moved", label: (n) => `${n} ${n === 1 ? "person" : "people"} moved to another unit` },
];

/** สรุปการเปลี่ยนแปลงก่อนบันทึก + เหตุผล (ไม่บังคับ เก็บใน Audit Trail) */
export function OrgChangeSummaryModal({
  changes,
  saving,
  error,
  onConfirm,
  onClose,
}: {
  changes: OrgChange[];
  saving: boolean;
  error: string;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  useEscapeToClose(!saving, onClose);
  const [reason, setReason] = useState("");
  const ok = !saving;
  const counts = SUMMARY.map((s) => ({ ...s, n: changes.filter((c) => c.kind === s.kind).length })).filter((s) => s.n > 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" aria-labelledby="org-summary-title">
      <div className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-xl bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
          <h2 id="org-summary-title" className="text-base font-semibold text-slate-900">
            Review {changes.length} change{changes.length === 1 ? "" : "s"}
          </h2>
          <button type="button" onClick={onClose} disabled={saving} aria-label="Close" className="rounded-full p-1 text-slate-400 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-3">
          {counts.length > 0 && (
            <ul className="mb-3 flex flex-wrap gap-1.5" data-testid="org-change-counts">
              {counts.map((s) => (
                <li
                  key={s.kind}
                  className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${s.kind === "supervisor_cleared" ? "bg-amber-50 text-amber-800 border border-amber-200" : "bg-slate-100 text-slate-700"}`}
                >
                  {s.label(s.n)}
                </li>
              ))}
            </ul>
          )}
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-slate-500">
              <tr>
                <th className="py-1 pr-2 font-medium">Item</th>
                <th className="py-1 pr-2 font-medium">Before</th>
                <th className="py-1 font-medium">After</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {changes.map((c, i) => (
                <tr key={`${c.id}-${c.field}-${i}`} className={`align-top ${c.kind === "supervisor_cleared" ? "bg-amber-50/60" : ""}`}>
                  <td className="py-1.5 pr-2">
                    <div className="font-medium text-slate-800">{c.subject}</div>
                    <div className="text-[11px] text-slate-400">{c.kind === "node_created" ? "new unit" : c.field}</div>
                  </td>
                  <td className="py-1.5 pr-2 text-slate-400 line-through decoration-slate-300">{c.kind === "node_created" ? "—" : formatAuditValue(c.before)}</td>
                  <td className="py-1.5 text-slate-800">{formatAuditValue(c.after)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="space-y-2 border-t border-slate-100 px-5 py-3">
          <label className="block space-y-1 text-xs text-slate-500">
            <span>Reason (optional, saved in the activity log)</span>
            <textarea
              rows={2}
              value={reason}
              maxLength={ORG_REASON_MAX}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. 2027 restructure"
              className="w-full rounded-md border border-slate-200 p-2 text-sm text-slate-800"
            />
          </label>
          {error && <p className="text-sm text-rose-600">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Back</Button>
            <Button type="button" onClick={() => onConfirm(reason.trim())} disabled={!ok} className="bg-emerald-600 text-white hover:bg-emerald-700">
              {saving ? "Saving…" : "Save changes"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
