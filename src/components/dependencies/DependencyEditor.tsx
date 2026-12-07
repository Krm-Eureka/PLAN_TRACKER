"use client";

import { useMemo, useState } from "react";
import { AlertTriangle, Link2, Loader2, Trash2 } from "lucide-react";
import { createDependency, deleteDependency, updateDependency } from "@/services/api";
import { showToast } from "@/utils/toast";
import { formatDateDDMMYYYY } from "@/utils/date";
import { DEPENDENCY_LAG_MAX, DEPENDENCY_LAG_MIN, DEPENDENCY_TYPES, DEPENDENCY_TYPE_LABEL, type DependencyType } from "@/constants/taskDependencies";
import { dependencyProblem, type DepTask } from "@/utils/taskDependencies";
import { useTaskDependencies } from "@/hooks/useTaskDependencies";

type TaskLite = { id?: string; task_name?: string; start_date?: string | null; due_date?: string | null; parent_task_id?: string | null; status?: string | null; task_order?: string | null };

const fieldCls = "h-8 rounded-md border border-slate-200 bg-white px-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/20";
const errMsg = (e: unknown, fallback: string) => (e as { response?: { data?: { message?: string } } }).response?.data?.message || fallback;

/**
 * "Depends on" ในหน้าต่างแก้งาน — เพิ่ม/แก้/ลบงานก่อนหน้า (บันทึกทันที ไม่ผูกกับปุ่ม Save ของฟอร์ม)
 * แก้ได้เฉพาะ PM/หัวหน้า (editable) · server ตรวจกติกาซ้ำ
 */
export function DependencyEditor({ projectKey, taskId, tasks, editable }: { projectKey: string; taskId: string; tasks: TaskLite[]; editable: boolean }) {
  const { dependencies, conflicts, loading, error, reload } = useTaskDependencies(projectKey);
  const [pred, setPred] = useState("");
  const [type, setType] = useState<DependencyType>("FS");
  const [lag, setLag] = useState("0");
  const [busy, setBusy] = useState(false);

  const depTasks: DepTask[] = useMemo(
    () =>
      tasks
        .filter((t): t is TaskLite & { id: string } => !!t.id)
        .map((t) => ({ id: t.id, task_name: t.task_name || t.id, start_date: t.start_date ?? null, due_date: t.due_date ?? null, parent_task_id: t.parent_task_id ?? null, finished: false })),
    [tasks]
  );
  const nameOf = useMemo(() => new Map(tasks.map((t) => [t.id, t.task_order ? `${t.task_order}. ${t.task_name}` : t.task_name || ""])), [tasks]);
  const mine = dependencies.filter((d) => d.successor_id === taskId);
  const conflict = conflicts.find((c) => c.successor_id === taskId);
  const options = depTasks.filter((t) => t.id !== taskId && dependencyProblem(depTasks, dependencies, t.id, taskId) === null);

  const lagNum = Number(lag);
  const lagOk = lag.trim() !== "" && Number.isInteger(lagNum) && lagNum >= DEPENDENCY_LAG_MIN && lagNum <= DEPENDENCY_LAG_MAX;

  const run = async (fn: () => Promise<unknown>, ok: string, fail: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      showToast.success(ok);
      reload();
    } catch (e) {
      showToast.error(fail, errMsg(e, "Try again"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3" data-testid="dependency-editor">
      <p className="flex items-center gap-1.5 text-sm font-medium text-slate-700">
        <Link2 className="h-4 w-4" /> Depends on
        {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />}
      </p>
      {error && (
        <p className="text-xs text-rose-600">
          {error}{" "}
          <button type="button" className="underline" onClick={reload}>
            Retry
          </button>
        </p>
      )}
      {conflict && (
        <p className="flex items-center gap-1.5 rounded-md bg-rose-50 px-2 py-1 text-xs text-rose-700" role="alert">
          <AlertTriangle className="h-3.5 w-3.5" /> Starts too early — the links allow {formatDateDDMMYYYY(conflict.earliest_start)} at the earliest.
        </p>
      )}
      {mine.length === 0 && !loading && <p className="text-xs text-slate-500">This task does not wait on any other task.</p>}
      <ul className="space-y-1">
        {mine.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center gap-2 rounded-md bg-white px-2 py-1 text-sm" data-testid={`dependency-${d.predecessor_id}`}>
            <span className="min-w-0 flex-1 truncate text-slate-800">{nameOf.get(d.predecessor_id) || "(another task)"}</span>
            {editable ? (
              <>
                <select
                  className={fieldCls}
                  value={d.type}
                  aria-label="Link type"
                  disabled={busy}
                  onChange={(e) => run(() => updateDependency(d.id, { type: e.target.value, expected_updated_at: d.updated_at }), "Link updated", "Could not update the link")}
                >
                  {DEPENDENCY_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {DEPENDENCY_TYPE_LABEL[t]}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  className={`${fieldCls} w-20`}
                  defaultValue={d.lag_days}
                  min={DEPENDENCY_LAG_MIN}
                  max={DEPENDENCY_LAG_MAX}
                  aria-label="Lag in days"
                  disabled={busy}
                  onBlur={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isInteger(v) && v !== d.lag_days) run(() => updateDependency(d.id, { lag_days: v, expected_updated_at: d.updated_at }), "Link updated", "Could not update the link");
                  }}
                />
                <button
                  type="button"
                  className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  aria-label={`Remove link to ${nameOf.get(d.predecessor_id) || "task"}`}
                  disabled={busy}
                  onClick={() => run(() => deleteDependency(d.id), "Link removed", "Could not remove the link")}
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </>
            ) : (
              <span className="text-xs text-slate-500">
                {DEPENDENCY_TYPE_LABEL[d.type]}
                {d.lag_days ? ` · ${d.lag_days > 0 ? "+" : ""}${d.lag_days} d` : ""}
              </span>
            )}
          </li>
        ))}
      </ul>
      {editable && (
        <div className="flex flex-wrap items-end gap-2 border-t border-slate-200 pt-2">
          <label className="min-w-[160px] flex-1">
            <span className="mb-0.5 block text-[11px] text-slate-500">Task</span>
            <select className={`${fieldCls} w-full`} value={pred} onChange={(e) => setPred(e.target.value)} aria-label="Task this one waits on">
              <option value="">Choose a task…</option>
              {options.map((t) => (
                <option key={t.id} value={t.id}>
                  {nameOf.get(t.id)}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="mb-0.5 block text-[11px] text-slate-500">Type</span>
            <select className={fieldCls} value={type} onChange={(e) => setType(e.target.value as DependencyType)} aria-label="New link type">
              {DEPENDENCY_TYPES.map((t) => (
                <option key={t} value={t}>
                  {DEPENDENCY_TYPE_LABEL[t]}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="mb-0.5 block text-[11px] text-slate-500">Lag (days)</span>
            <input type="number" className={`${fieldCls} w-20`} value={lag} onChange={(e) => setLag(e.target.value)} min={DEPENDENCY_LAG_MIN} max={DEPENDENCY_LAG_MAX} aria-label="New link lag" />
          </label>
          <button
            type="button"
            disabled={!pred || !lagOk || busy}
            onClick={() =>
              run(
                async () => {
                  await createDependency({ predecessor_id: pred, successor_id: taskId, type, lag_days: lagNum });
                  setPred("");
                  setLag("0");
                },
                "Link added",
                "Could not add the link"
              )
            }
            className="h-8 rounded-md bg-slate-900 px-3 text-sm font-medium text-white disabled:opacity-40"
          >
            Add link
          </button>
          {!lagOk && <span className="w-full text-[11px] text-rose-600">Lag must be a whole number from {DEPENDENCY_LAG_MIN} to {DEPENDENCY_LAG_MAX}.</span>}
        </div>
      )}
    </div>
  );
}
