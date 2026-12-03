"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { CornerDownRight, LayoutTemplate, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/ui/DateInput";
import { api } from "@/lib/axios";
import { showToast } from "@/utils/toast";
import { apiErrorMessage } from "@/utils/apiErrorMessage";
import { formatDateDDMMYYYY } from "@/utils/date";
import { todayStr, isValidDateStr } from "@/utils/week";
import { templateTaskDates } from "@/utils/projectTemplates";
import { useEscapeToClose } from "@/hooks/useEscapeToClose";
import { useProjectTemplates, useTemplateDetail } from "@/hooks/useProjectTemplates";
import { TemplatePicker } from "@/components/templates/TemplatePicker";
import { RequiredMark, RequiredHint } from "@/components/ui/RequiredMark";

/** แสดงตัวอย่างได้สูงสุดเท่านี้แถว (ที่เหลือบอกเป็นจำนวน) */
const PREVIEW_ROWS = 50;

/**
 * เพิ่มงานจากเทมเพลตให้โปรเจกต์นี้: เลือกเทมเพลต + วันตั้งต้น → ดูตัวอย่างวันที่ → ยืนยัน
 * งานเดิมอยู่ครบ งานใหม่ต่อท้าย (สถานะ To Do, ยังไม่มีผู้รับผิดชอบ)
 */
export function AddTasksFromTemplateButton({ project }: { project: { id?: string; project_code?: string | null; start_date?: string | null } }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen(true);
        }}
        title="Add tasks to this project from a template"
        aria-label="Add tasks from template"
        className="gap-1.5"
      >
        <LayoutTemplate className="h-4 w-4" />
        <span className="hidden sm:inline">Add tasks from template</span>
      </Button>
      {open && <AddFromTemplateDialog project={project} onClose={() => setOpen(false)} />}
    </>
  );
}

function AddFromTemplateDialog({ project, onClose }: { project: { id?: string; project_code?: string | null; start_date?: string | null }; onClose: () => void }) {
  const router = useRouter();
  const { templates, error: listError } = useProjectTemplates(true);
  const [templateId, setTemplateId] = useState("");
  const [anchor, setAnchor] = useState(isValidDateStr(project.start_date) ? project.start_date.slice(0, 10) : todayStr());
  const [saving, setSaving] = useState(false);
  const { template, error: detailError } = useTemplateDetail(templateId || null);
  useEscapeToClose(true, onClose);

  const validAnchor = isValidDateStr(anchor);
  const rows = template && validAnchor ? template.tasks.map((t) => ({ ...t, ...templateTaskDates(anchor, t.start_offset_days, t.duration_days) })) : [];

  const apply = async () => {
    if (!template || !validAnchor) return;
    setSaving(true);
    try {
      const key = encodeURIComponent(String(project.id || project.project_code || ""));
      const { data } = await api.post<{ created: number }>(`/api/projects/${key}/apply-template`, { template_id: template.id, anchor_date: anchor });
      showToast.success(`Added ${data.created} tasks from “${template.name}”`);
      onClose();
      router.refresh();
    } catch (e) {
      showToast.error(apiErrorMessage(e, "Could not add tasks from the template"));
    } finally {
      setSaving(false);
    }
  };

  const field = "h-9 w-full rounded-md border border-slate-200 bg-white px-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20";

  // portal: ปุ่มอยู่ในเมนู "More" ที่ถูกซ่อนตอนปิดเมนู
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-2 sm:p-6" role="dialog" aria-modal="true" aria-label="Add tasks from template">
      <div className="w-full max-w-3xl rounded-xl bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <h2 className="text-base font-semibold text-slate-900">Add tasks from template</h2>
          <button type="button" onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 p-4">
          {listError && <p className="text-sm text-rose-600">{listError}</p>}
          {templates && !templates.length && (
            <p className="rounded-md border border-dashed border-slate-200 p-4 text-center text-sm text-slate-500">
              No templates yet. People with “Manage templates” can create them in Settings, or save a project as a template.
            </p>
          )}
          {templates && templates.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
              <label className="text-xs text-slate-600">
                Template <RequiredMark />
                <TemplatePicker
                  templates={templates}
                  value={templateId}
                  onChange={setTemplateId}
                  projectCode={project.project_code}
                  allowNone={false}
                  className={`${field} mt-1`}
                />
              </label>
              <label className="text-xs text-slate-600">
                Start from (day 1) <RequiredMark />
                <DateInput value={anchor} onChange={(e) => setAnchor(e.target.value)} className={`${field} mt-1`} aria-label="Start from" />
              </label>
            </div>
          )}

          {detailError && <p className="text-sm text-rose-600">{detailError}</p>}
          {templateId && !template && !detailError && <p className="text-sm text-slate-400">Loading…</p>}
          {template && (
            <>
              <p className="text-xs text-slate-500">
                {template.tasks.length} tasks will be <strong>added</strong> after the existing ones (status To Do, no assignee yet). Existing tasks are not changed.
              </p>
              <div className="max-h-[50vh] overflow-auto rounded-lg border border-slate-200">
                <table className="w-full text-xs" data-testid="template-preview">
                  <thead className="sticky top-0 bg-slate-50 text-left text-slate-500">
                    <tr>
                      <th className="px-3 py-2">Task</th>
                      <th className="w-28 px-3 py-2">Start</th>
                      <th className="w-28 px-3 py-2">Due</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.slice(0, PREVIEW_ROWS).map((t) => (
                      <tr key={t.key}>
                        <td className="px-3 py-1.5 text-slate-700">
                          <span className={`flex items-center gap-1 ${t.parent_key ? "pl-4" : "font-medium"}`}>
                            {t.parent_key && <CornerDownRight className="h-3 w-3 text-slate-300" />}
                            {t.task_name}
                          </span>
                        </td>
                        <td className="px-3 py-1.5 tabular-nums text-slate-600">{formatDateDDMMYYYY(t.start_date)}</td>
                        <td className="px-3 py-1.5 tabular-nums text-slate-600">{formatDateDDMMYYYY(t.due_date)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {rows.length > PREVIEW_ROWS && (
                  <p className="border-t border-slate-100 px-3 py-2 text-xs text-slate-500">…and {rows.length - PREVIEW_ROWS} more tasks</p>
                )}
              </div>
            </>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-4 py-3">
          <RequiredHint show={!templateId || !validAnchor} className="mr-auto" />
          <button type="button" onClick={onClose} className="rounded-md px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50">
            Cancel
          </button>
          <button
            type="button"
            onClick={apply}
            disabled={!template || !validAnchor || saving}
            className="rounded-md bg-emerald-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {saving ? "Adding…" : template ? `Add ${template.tasks.length} tasks` : "Add tasks"}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
