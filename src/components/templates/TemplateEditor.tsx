"use client";

import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowDown, ArrowUp, CornerDownRight, IndentDecrease, IndentIncrease, Plus, Trash2, X } from "lucide-react";
import { api } from "@/lib/axios";
import { showToast } from "@/utils/toast";
import { useEscapeToClose } from "@/hooks/useEscapeToClose";
import { apiErrorMessage } from "@/utils/apiErrorMessage";
import { TASK_TYPES } from "@/constants/taskTypes";
import { sanitizePhaseTags } from "@/constants/phaseTags";
import {
  TEMPLATE_DAYS_MAX,
  TEMPLATE_NAME_MAX,
  TEMPLATE_PRIORITIES,
  TEMPLATE_TASK_NAME_MAX,
  type TemplateTaskInput,
} from "@/constants/projectTemplates";
import {
  indentTemplateTask,
  insertSubtask,
  moveTemplateTask,
  outdentTemplateTask,
  removeTemplateTask,
  templateTaskIssues,
} from "@/utils/projectTemplates";
import { RequiredMark, RequiredHint } from "@/components/ui/RequiredMark";
import { isBlank } from "@/utils/required";

export type TemplateDraft = {
  id?: string;
  name: string;
  description: string | null;
  project_type: string | null;
  is_active: boolean;
  tasks: TemplateTaskInput[];
};

const newKey = () => `new-${Math.random().toString(36).slice(2, 10)}`;
const blankTask = (): TemplateTaskInput => ({
  key: newKey(),
  parent_key: null,
  task_name: "",
  description: null,
  priority: null,
  task_type: null,
  phase_tags: [],
  start_offset_days: 0,
  duration_days: 1,
});
const clampInt = (v: string, min: number) => Math.min(TEMPLATE_DAYS_MAX, Math.max(min, Math.round(Number(v) || 0)));

/**
 * หน้าต่างแก้เทมเพลต (สร้างใหม่ / แก้ / บันทึกจากโปรเจกต์)
 * วันในตาราง: "Start day" 1 = วันเริ่มโปรเจกต์ (เก็บเป็น offset = day - 1), "Days" = ระยะเวลา
 */
export function TemplateEditor({
  initial,
  taskLimit,
  onClose,
  onSaved,
}: {
  initial: TemplateDraft;
  /** งานสูงสุดต่อเทมเพลตที่แอดมินตั้งไว้ (TemplateList.task_limit) */
  taskLimit: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  /** เตือนเมื่อใกล้เพดาน (90%) */
  const nearLimit = Math.floor(taskLimit * 0.9);
  const [draft, setDraft] = useState<TemplateDraft>(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEscapeToClose(true, onClose);

  const tasks = draft.tasks;
  const count = tasks.length;
  const atLimit = count >= taskLimit;
  const issues = useMemo(() => templateTaskIssues(tasks, taskLimit), [tasks, taskLimit]);
  const setTasks = (next: TemplateTaskInput[]) => setDraft((d) => ({ ...d, tasks: next }));
  const patchTask = (i: number, patch: Partial<TemplateTaskInput>) => setTasks(tasks.map((t, j) => (j === i ? { ...t, ...patch } : t)));

  // ช่องบังคับ: ชื่อเทมเพลต + ชื่อทุกงาน
  const missing = isBlank(draft.name) || tasks.some((t) => isBlank(t.task_name));

  const save = async () => {
    setError("");
    if (!draft.name.trim()) return setError("Enter a template name");
    const unnamed = tasks.findIndex((t) => !t.task_name.trim());
    if (unnamed >= 0) return setError(`Task ${unnamed + 1} needs a name`);
    if (issues.length) return setError(issues[0].message);
    setSaving(true);
    try {
      const body = { ...draft, id: undefined };
      if (draft.id) await api.put(`/api/project-templates/${encodeURIComponent(draft.id)}`, body);
      else await api.post("/api/project-templates", body);
      showToast.success(`Saved template “${draft.name.trim()}”`);
      onSaved();
    } catch (e) {
      setError(apiErrorMessage(e, "Could not save the template"));
    } finally {
      setSaving(false);
    }
  };

  const cell = "h-8 rounded-md border border-slate-200 bg-white px-2 text-xs focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20";
  const iconBtn = "rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30";

  // portal ไปที่ body: ปุ่มเปิดอาจอยู่ในเมนู "More" ที่ถูกซ่อน (display:none) ตอนเมนูปิด
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-2 sm:p-6" role="dialog" aria-modal="true" aria-label="Edit template">
      <div className="w-full max-w-6xl rounded-xl bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <h2 className="text-base font-semibold text-slate-900">{draft.id ? "Edit template" : "New template"}</h2>
          <button type="button" onClick={onClose} className={iconBtn} aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 p-4">
          <div className="grid gap-3 sm:grid-cols-[1fr_8rem_auto]">
            <label className="text-xs text-slate-600">
              Name <RequiredMark />
              <input
                className={`${cell} mt-1 w-full text-sm`}
                value={draft.name}
                maxLength={TEMPLATE_NAME_MAX}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                placeholder="e.g. Machine (M) standard"
                autoFocus
              />
            </label>
            <label className="text-xs text-slate-600" title="Letters in the project code, e.g. M in 26M030 — used to suggest this template">
              Project type
              <input
                className={`${cell} mt-1 w-full text-sm uppercase`}
                value={draft.project_type ?? ""}
                maxLength={4}
                onChange={(e) => setDraft({ ...draft, project_type: e.target.value.toUpperCase().replace(/[^A-Z]/g, "") || null })}
                placeholder="M"
              />
            </label>
            <label className="flex items-end gap-2 pb-2 text-xs text-slate-600">
              <input type="checkbox" checked={draft.is_active} onChange={(e) => setDraft({ ...draft, is_active: e.target.checked })} />
              Active (people can use it)
            </label>
          </div>
          <label className="block text-xs text-slate-600">
            Description
            <textarea
              className="mt-1 w-full rounded-md border border-slate-200 px-2 py-1.5 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              rows={2}
              value={draft.description ?? ""}
              onChange={(e) => setDraft({ ...draft, description: e.target.value || null })}
            />
          </label>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-500">Start day 1 = the project&apos;s start date · Days = how long the task takes (calendar days)</p>
            <p
              data-testid="template-task-count"
              className={`text-xs font-medium tabular-nums ${atLimit ? "text-rose-600" : count >= nearLimit ? "text-amber-600" : "text-slate-500"}`}
            >
              {count} / {taskLimit} tasks
            </p>
          </div>
          {count > taskLimit ? (
            <p role="status" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              Over the limit: a template can now have up to {taskLimit} tasks (main tasks and subtasks together). Remove{" "}
              {count - taskLimit} task{count - taskLimit === 1 ? "" : "s"} before saving. The saved template can still be used as it is.
            </p>
          ) : atLimit ? (
            <p role="status" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              Limit reached: a template can have up to {taskLimit} tasks (main tasks and subtasks together). Remove a task to add another.
            </p>
          ) : count >= nearLimit ? (
            <p role="status" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
              Close to the limit: {taskLimit - count} more task{taskLimit - count === 1 ? "" : "s"} can be added (up to {taskLimit} per template).
            </p>
          ) : null}

          <div className="max-h-[55vh] overflow-auto rounded-lg border border-slate-200">
            <table className="w-full min-w-[900px] text-xs">
              <thead className="sticky top-0 bg-slate-50 text-left text-slate-500">
                <tr>
                  <th className="w-8 px-2 py-2">#</th>
                  <th className="px-2 py-2">
                    Task <RequiredMark />
                  </th>
                  <th className="w-20 px-2 py-2">Start day</th>
                  <th className="w-20 px-2 py-2">Days</th>
                  <th className="w-24 px-2 py-2">Priority</th>
                  <th className="w-40 px-2 py-2">Type</th>
                  <th className="w-36 px-2 py-2">Phase tags</th>
                  <th className="w-44 px-2 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {tasks.map((t, i) => {
                  const isSub = t.parent_key !== null;
                  return (
                    <tr key={t.key} className={isSub ? "bg-slate-50/50" : ""}>
                      <td className="px-2 py-1 text-slate-400 tabular-nums">{i + 1}</td>
                      <td className="px-2 py-1">
                        <div className={`flex items-center gap-1 ${isSub ? "pl-5" : ""}`}>
                          {isSub && <CornerDownRight className="h-3.5 w-3.5 shrink-0 text-slate-300" />}
                          <input
                            className={`${cell} w-full`}
                            value={t.task_name}
                            maxLength={TEMPLATE_TASK_NAME_MAX}
                            onChange={(e) => patchTask(i, { task_name: e.target.value })}
                            aria-label={`Task ${i + 1} name`}
                            placeholder={isSub ? "Subtask name" : "Task name"}
                          />
                        </div>
                      </td>
                      <td className="px-2 py-1">
                        <input
                          type="number"
                          min={1}
                          max={TEMPLATE_DAYS_MAX + 1}
                          className={`${cell} w-full`}
                          value={t.start_offset_days + 1}
                          onChange={(e) => patchTask(i, { start_offset_days: clampInt(e.target.value, 1) - 1 })}
                          aria-label={`Task ${i + 1} start day`}
                        />
                      </td>
                      <td className="px-2 py-1">
                        <input
                          type="number"
                          min={1}
                          max={TEMPLATE_DAYS_MAX}
                          className={`${cell} w-full`}
                          value={t.duration_days}
                          onChange={(e) => patchTask(i, { duration_days: clampInt(e.target.value, 1) })}
                          aria-label={`Task ${i + 1} days`}
                        />
                      </td>
                      <td className="px-2 py-1">
                        <select className={`${cell} w-full`} value={t.priority ?? ""} onChange={(e) => patchTask(i, { priority: e.target.value || null })} aria-label={`Task ${i + 1} priority`}>
                          <option value="">—</option>
                          {TEMPLATE_PRIORITIES.map((p) => (
                            <option key={p} value={p}>{p}</option>
                          ))}
                        </select>
                      </td>
                      <td className="px-2 py-1">
                        <select className={`${cell} w-full`} value={t.task_type ?? ""} onChange={(e) => patchTask(i, { task_type: e.target.value || null })} aria-label={`Task ${i + 1} type`}>
                          <option value="">—</option>
                          {TASK_TYPES.map((tt) => (
                            <option key={tt.key} value={tt.key}>{tt.label}</option>
                          ))}
                        </select>
                      </td>
                      <td className="px-2 py-1">
                        <PhaseTagInput value={t.phase_tags} onChange={(phase_tags) => patchTask(i, { phase_tags })} className={`${cell} w-full uppercase`} label={`Task ${i + 1} phase tags`} />
                      </td>
                      <td className="px-2 py-1">
                        <div className="flex items-center justify-end">
                          <button type="button" className={iconBtn} title="Move up" aria-label={`Move task ${i + 1} up`} onClick={() => setTasks(moveTemplateTask(tasks, i, -1))}>
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button type="button" className={iconBtn} title="Move down" aria-label={`Move task ${i + 1} down`} onClick={() => setTasks(moveTemplateTask(tasks, i, 1))}>
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          {isSub ? (
                            <button type="button" className={iconBtn} title="Make it a main task" aria-label={`Make task ${i + 1} a main task`} onClick={() => setTasks(outdentTemplateTask(tasks, i))}>
                              <IndentDecrease className="h-3.5 w-3.5" />
                            </button>
                          ) : (
                            <>
                              <button type="button" className={iconBtn} title="Make it a subtask of the task above" aria-label={`Make task ${i + 1} a subtask`} onClick={() => setTasks(indentTemplateTask(tasks, i))}>
                                <IndentIncrease className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                className={iconBtn}
                                title={atLimit ? `Up to ${taskLimit} tasks per template` : "Add a subtask"}
                                aria-label={`Add a subtask to task ${i + 1}`}
                                disabled={atLimit}
                                onClick={() => setTasks(insertSubtask(tasks, i, { ...blankTask(), start_offset_days: t.start_offset_days }))}
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                          <button type="button" className={`${iconBtn} hover:text-rose-600`} title={isSub ? "Delete" : "Delete (with its subtasks)"} aria-label={`Delete task ${i + 1}`} onClick={() => setTasks(removeTemplateTask(tasks, i))}>
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {!tasks.length && (
                  <tr>
                    <td colSpan={8} className="px-3 py-6 text-center text-slate-400">No tasks yet</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <button
            type="button"
            disabled={atLimit}
            title={atLimit ? `Up to ${taskLimit} tasks per template` : undefined}
            onClick={() => {
              const last = tasks[tasks.length - 1];
              setTasks([...tasks, { ...blankTask(), start_offset_days: last ? last.start_offset_days + last.duration_days : 0 }]);
            }}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" /> Add task
          </button>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-4 py-3">
          {error && <p role="alert" className="mr-auto text-sm text-rose-600">{error}</p>}
          <RequiredHint show={!error && missing} className="mr-auto" />
          <button type="button" onClick={onClose} className="rounded-md px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50">
            Cancel
          </button>
          <button type="button" onClick={save} disabled={saving || missing} className="rounded-md bg-emerald-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50">
            {saving ? "Saving…" : "Save template"}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

/** ช่อง phase tag: พิมพ์คั่นด้วย , แล้วจัดรูปเมื่อออกจากช่อง (tag ที่ไม่รู้จักถูกตัดทิ้ง) */
function PhaseTagInput({ value, onChange, className, label }: { value: string[]; onChange: (v: string[]) => void; className: string; label: string }) {
  const [text, setText] = useState(value.join(", "));
  return (
    <input
      className={className}
      value={text}
      aria-label={label}
      placeholder="e.g. KC, SD"
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        const tags = sanitizePhaseTags(text);
        setText(tags.join(", "));
        onChange(tags);
      }}
    />
  );
}
