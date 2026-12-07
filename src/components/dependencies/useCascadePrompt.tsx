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

type Preview = CascadePreviewDto & { signature: string };
type Pending = { taskId: string; start: string; due: string; preview: Preview; resolve: (shifted: boolean) => void };

/**
 * หลังบันทึกวันใหม่ของงาน: แสดงงานที่รองานนี้และเริ่มเร็วเกินไป — ไม่มีงานไหนขยับจนกว่าผู้ใช้ติ๊กเลือกเอง
 * ติ๊กแต่ละครั้งขอ preview ใหม่เฉพาะงานที่เลือก (วันใหม่แม่นยำ + signature สำหรับยืนยัน)
 * offer() คืน true เมื่อเลื่อนแล้ว · ไม่มีงานเกี่ยวข้อง = คืน false ทันทีโดยไม่เปิดหน้าต่าง
 */
export function useCascadePrompt() {
  const [pending, setPending] = useState<Pending | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [selPreview, setSelPreview] = useState<Preview | null>(null);
  const [checking, setChecking] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const pendingRef = useRef<Pending | null>(null);
  const seq = useRef(0);

  const close = useCallback((shifted: boolean) => {
    pendingRef.current?.resolve(shifted);
    pendingRef.current = null;
    seq.current += 1;
    setPending(null);
    setSelected(new Set());
    setSelPreview(null);
    setChecking(false);
    setReason("");
  }, []);
  useEscapeToClose(!!pending && !busy, () => close(false));

  const offer = useCallback(async (taskId: string, start: string, due: string): Promise<boolean> => {
    if (!taskId || !start || !due) return false;
    let preview: Preview;
    try {
      preview = await previewCascade({ task_id: taskId, start_date: start, due_date: due });
    } catch {
      // ไม่มีสิทธิ์/ไม่มีวันที่ = ไม่ต้องถาม (การบันทึกวันของงานนี้สำเร็จไปแล้ว)
      return false;
    }
    if (!preview.moves.length && !preview.blocked_finished.length) return false;
    return new Promise<boolean>((resolve) => {
      const p = { taskId, start, due, preview, resolve };
      pendingRef.current = p;
      setPending(p);
    });
  }, []);

  const choose = async (next: ReadonlySet<string>) => {
    if (!pending) return;
    setSelected(next);
    const run = ++seq.current;
    if (!next.size) {
      setSelPreview(null);
      setChecking(false);
      return;
    }
    setChecking(true);
    try {
      const r = await previewCascade({ task_id: pending.taskId, start_date: pending.start, due_date: pending.due, only: [...next] });
      if (run === seq.current) setSelPreview(r);
    } catch {
      if (run === seq.current) setSelPreview(null);
    } finally {
      if (run === seq.current) setChecking(false);
    }
  };

  const shift = async () => {
    if (!pending || !selPreview || busy) return;
    setBusy(true);
    try {
      const r = await applyCascade({ task_id: pending.taskId, only: [...selected], signature: selPreview.signature, reason: reason.trim() || null });
      showToast.success("Tasks shifted", `${r.moved} task(s) moved`);
      close(true);
    } catch (e: unknown) {
      const err = e as { response?: { data?: { message?: string } } };
      showToast.error("Could not shift the tasks", err.response?.data?.message || "Try again");
    } finally {
      setBusy(false);
    }
  };

  const forbiddenIds = new Set(pending?.preview.forbidden.map((f) => f.task_id) ?? []);
  const choosable = pending?.preview.moves.filter((m) => !forbiddenIds.has(m.task_id)) ?? [];
  const planned = new Map(selPreview?.moves.map((m) => [m.task_id, m]) ?? []);
  const moveCount = selPreview?.moves.length ?? 0;
  const canShift = !busy && !checking && !!selPreview && moveCount > 0 && !selPreview.forbidden.length && !selPreview.truncated;
  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    void choose(next);
  };

  const node =
    pending && typeof document !== "undefined"
      ? createPortal(
          <div className="fixed inset-0 z-[10050] flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" aria-label="Shift following tasks">
            <div className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white shadow-xl">
              <div className="border-b border-slate-100 px-5 py-4">
                <h3 className="text-lg font-semibold text-slate-800">
                  {pending.preview.moves.length ? "Tasks waiting on this one now start too early" : "Some linked tasks are already finished"}
                </h3>
                <p className="mt-0.5 text-sm text-slate-500">Nothing moves unless you tick it. Ticked tasks keep their length; finished tasks never move.</p>
              </div>
              <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4 text-sm" data-testid="cascade-preview">
                {pending.preview.moves.length > 0 && (
                  <div className="rounded-lg border border-slate-200">
                    {choosable.length > 1 && (
                      <label className="flex items-center gap-2 border-b border-slate-100 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-600">
                        <input
                          type="checkbox"
                          checked={choosable.every((m) => selected.has(m.task_id))}
                          onChange={(e) => void choose(new Set(e.target.checked ? choosable.map((m) => m.task_id) : []))}
                          disabled={busy}
                          aria-label="Select all"
                        />
                        Select all
                      </label>
                    )}
                    <ul className="divide-y divide-slate-100">
                      {pending.preview.moves.map((m) => {
                        const locked = forbiddenIds.has(m.task_id);
                        const on = selected.has(m.task_id);
                        const plan = planned.get(m.task_id);
                        return (
                          <li key={m.task_id}>
                            <label className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-2 ${locked ? "opacity-60" : "cursor-pointer"}`}>
                              <input type="checkbox" checked={on} disabled={locked || busy} onChange={() => toggle(m.task_id)} aria-label={`Shift ${m.task_name}`} />
                              <span className="min-w-0 flex-1 truncate font-medium text-slate-800">{m.task_name}</span>
                              <span className="text-xs text-slate-500">
                                {formatDateDDMMYYYY(m.from_start)} – {formatDateDDMMYYYY(m.from_due)}
                              </span>
                              {on && plan ? (
                                <>
                                  <ArrowRight className="h-3 w-3 text-slate-400" />
                                  <span className="text-xs font-medium text-emerald-700">
                                    {formatDateDDMMYYYY(plan.to_start)} – {formatDateDDMMYYYY(plan.to_due)}
                                  </span>
                                </>
                              ) : (
                                <span className="text-xs text-slate-400">{on ? (checking ? "checking…" : "no shift needed") : locked ? "no permission" : "stays"}</span>
                              )}
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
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
                {selPreview?.truncated && <p className="rounded-md bg-rose-50 p-2 text-xs text-rose-700">Too many tasks to shift at once.</p>}
                {selected.size > 0 && (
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
                  {pending.preview.moves.length ? "Keep all" : "OK"}
                </Button>
                {pending.preview.moves.length > 0 && (
                  <Button type="button" onClick={shift} disabled={!canShift} className="gap-1.5 bg-emerald-600 text-white hover:bg-emerald-700">
                    {(busy || checking) && <Loader2 className="h-4 w-4 animate-spin" />} {moveCount ? `Shift ${moveCount} selected` : "Shift selected"}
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
