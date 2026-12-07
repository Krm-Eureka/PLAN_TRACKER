"use client";

import { useCallback, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, ArrowRight, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { applyCascade, previewCascade } from "@/services/api";
import { showToast } from "@/utils/toast";
import { formatDateDDMMYYYY } from "@/utils/date";
import { DEPENDENCY_REASON_MAX, type CascadePreviewDto } from "@/constants/taskDependencies";
import { useEscapeToClose } from "@/hooks/useEscapeToClose";

type Pending = { taskId: string; preview: CascadePreviewDto & { signature: string }; resolve: (shifted: boolean) => void };

/**
 * หลังบันทึกวันใหม่ของงาน: ถ้ามีงานที่รองานนี้ต้องเลื่อนตาม ถามผู้ใช้ก่อน (Shift / Keep)
 * offer() คืน true เมื่อเลื่อนแล้ว · ไม่มีงานต้องเลื่อน = คืน false ทันทีโดยไม่เปิดหน้าต่าง
 */
export function useCascadePrompt() {
  const [pending, setPending] = useState<Pending | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const pendingRef = useRef<Pending | null>(null);

  const close = useCallback((shifted: boolean) => {
    pendingRef.current?.resolve(shifted);
    pendingRef.current = null;
    setPending(null);
    setReason("");
  }, []);
  useEscapeToClose(!!pending && !busy, () => close(false));

  const offer = useCallback(async (taskId: string, start: string, due: string): Promise<boolean> => {
    if (!taskId || !start || !due) return false;
    let preview: Pending["preview"];
    try {
      preview = await previewCascade({ task_id: taskId, start_date: start, due_date: due });
    } catch {
      // ไม่มีสิทธิ์/ไม่มีวันที่ = ไม่ต้องถาม (การบันทึกวันของงานนี้สำเร็จไปแล้ว)
      return false;
    }
    if (!preview.moves.length && !preview.blocked_finished.length) return false;
    return new Promise<boolean>((resolve) => {
      const p = { taskId, preview, resolve };
      pendingRef.current = p;
      setPending(p);
    });
  }, []);

  const shift = async () => {
    if (!pending || busy) return;
    setBusy(true);
    try {
      const r = await applyCascade({ task_id: pending.taskId, signature: pending.preview.signature, reason: reason.trim() || null });
      showToast.success("Following tasks shifted", `${r.moved} task(s) moved`);
      close(true);
    } catch (e: unknown) {
      const err = e as { response?: { data?: { message?: string } } };
      showToast.error("Could not shift the tasks", err.response?.data?.message || "Try again");
    } finally {
      setBusy(false);
    }
  };

  const node =
    pending && typeof document !== "undefined"
      ? createPortal(
          <div className="fixed inset-0 z-[10050] flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" aria-label="Shift following tasks">
            <div className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white shadow-xl">
              <div className="border-b border-slate-100 px-5 py-4">
                <h3 className="text-lg font-semibold text-slate-800">
                  {pending.preview.moves.length ? `Shift ${pending.preview.moves.length} following task(s)?` : "Some linked tasks are already finished"}
                </h3>
                <p className="mt-0.5 text-sm text-slate-500">These tasks wait on the one you just changed. Their length stays the same; finished tasks never move.</p>
              </div>
              <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4 text-sm" data-testid="cascade-preview">
                {pending.preview.moves.length > 0 && (
                  <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                    {pending.preview.moves.map((m) => (
                      <li key={m.task_id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-2">
                        <span className="min-w-0 flex-1 truncate font-medium text-slate-800">{m.task_name}</span>
                        <span className="text-xs text-slate-500">
                          {formatDateDDMMYYYY(m.from_start)} – {formatDateDDMMYYYY(m.from_due)}
                        </span>
                        <ArrowRight className="h-3 w-3 text-slate-400" />
                        <span className="text-xs font-medium text-emerald-700">
                          {formatDateDDMMYYYY(m.to_start)} – {formatDateDDMMYYYY(m.to_due)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {pending.preview.blocked_finished.length > 0 && (
                  <p className="flex gap-1.5 rounded-md bg-amber-50 p-2 text-xs text-amber-800">
                    <AlertTriangle className="h-4 w-4 shrink-0" /> Finished tasks stay where they are and will show a date conflict:{" "}
                    {pending.preview.blocked_finished.map((b) => b.task_name).join(", ")}
                  </p>
                )}
                {pending.preview.forbidden.length > 0 && (
                  <p className="rounded-md bg-rose-50 p-2 text-xs text-rose-700">
                    You cannot move {pending.preview.forbidden.map((f) => f.task_name).join(", ")}. Ask the project manager to shift them.
                  </p>
                )}
                {pending.preview.truncated && <p className="rounded-md bg-rose-50 p-2 text-xs text-rose-700">Too many tasks to shift at once.</p>}
                {pending.preview.moves.length > 0 && (
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-slate-600">Reason (optional, saved in the activity log)</span>
                    <input
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      maxLength={DEPENDENCY_REASON_MAX}
                      className="h-9 w-full rounded-md border border-slate-200 px-2 text-sm"
                      aria-label="Reason"
                    />
                  </label>
                )}
              </div>
              <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">
                <Button type="button" variant="outline" onClick={() => close(false)} disabled={busy}>
                  {pending.preview.moves.length ? "Keep them" : "OK"}
                </Button>
                {pending.preview.moves.length > 0 && (
                  <Button
                    type="button"
                    onClick={shift}
                    disabled={busy || pending.preview.forbidden.length > 0 || pending.preview.truncated}
                    className="gap-1.5 bg-emerald-600 text-white hover:bg-emerald-700"
                  >
                    {busy && <Loader2 className="h-4 w-4 animate-spin" />} Shift {pending.preview.moves.length} task(s)
                  </Button>
                )}
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  return { offer, node, open: !!pending };
}
