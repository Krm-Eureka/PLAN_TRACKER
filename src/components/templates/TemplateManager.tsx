"use client";

import { useCallback, useEffect, useState } from "react";
import { Copy, Pencil, Plus, Trash2 } from "lucide-react";
import { api } from "@/lib/axios";
import { showToast } from "@/utils/toast";
import { apiErrorMessage } from "@/utils/apiErrorMessage";
import type { TemplateDetail, TemplateList, TemplateSummary } from "@/constants/projectTemplates";
import { TemplateEditor, type TemplateDraft } from "@/components/templates/TemplateEditor";

const EMPTY: TemplateDraft = { name: "", description: null, project_type: null, is_active: true, tasks: [] };

/** รายการเทมเพลต (Settings) — สำหรับผู้มีสิทธิ์จัดการเทมเพลต */
export function TemplateManager() {
  const [list, setList] = useState<TemplateSummary[] | null>(null);
  const [taskLimit, setTaskLimit] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<TemplateDraft | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.get<TemplateList>("/api/project-templates", { params: { include_inactive: "1" } });
      setList(res.data.templates);
      setTaskLimit(res.data.task_limit);
      setError("");
    } catch (e) {
      setError(apiErrorMessage(e, "Could not load templates"));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const open = async (t: TemplateSummary, copy = false) => {
    try {
      const { data } = await api.get<{ template: TemplateDetail }>(`/api/project-templates/${encodeURIComponent(t.id)}`);
      const d = data.template;
      setEditing({
        id: copy ? undefined : d.id,
        name: copy ? `${d.name} (copy)` : d.name,
        description: d.description,
        project_type: d.project_type,
        is_active: d.is_active,
        tasks: d.tasks.map(({ id: _id, ...task }) => task),
      });
    } catch (e) {
      showToast.error(apiErrorMessage(e, "Could not open the template"));
    }
  };

  const remove = async (t: TemplateSummary) => {
    try {
      await api.delete(`/api/project-templates/${encodeURIComponent(t.id)}`);
      showToast.success(`Deleted template “${t.name}”`);
      setConfirmId(null);
      void load();
    } catch (e) {
      showToast.error(apiErrorMessage(e, "Could not delete the template"));
    }
  };

  return (
    <div className="space-y-3" data-testid="template-manager">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-500">
          Standard task lists for new projects. Projects copy the tasks, so editing a template never changes existing projects.
        </p>
        <button
          type="button"
          onClick={() => setEditing(EMPTY)}
          className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
        >
          <Plus className="h-3.5 w-3.5" /> New template
        </button>
      </div>

      {error && <p className="text-sm text-rose-600">{error}</p>}
      {!list && !error && <p className="text-sm text-slate-400">Loading…</p>}
      {list && !list.length && <p className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-sm text-slate-400">No templates yet</p>}

      {list && list.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                <th className="py-2 pr-3 font-medium">Template</th>
                <th className="py-2 pr-3 font-medium">Type</th>
                <th className="py-2 pr-3 text-right font-medium">Tasks</th>
                <th className="py-2 pr-3 font-medium">Status</th>
                <th className="py-2 pr-3 font-medium">Updated</th>
                <th />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {list.map((t) => (
                <tr key={t.id}>
                  <td className="py-2 pr-3">
                    <p className="font-medium text-slate-800">{t.name}</p>
                    {t.description && <p className="line-clamp-1 text-xs text-slate-500">{t.description}</p>}
                  </td>
                  <td className="py-2 pr-3 text-slate-600">{t.project_type || "—"}</td>
                  <td className="py-2 pr-3 text-right tabular-nums text-slate-600">{t.task_count}</td>
                  <td className="py-2 pr-3">
                    <span className={`rounded-full border px-2 py-0.5 text-xs ${t.is_active ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-slate-50 text-slate-500"}`}>
                      {t.is_active ? "Active" : "Off"}
                    </span>
                  </td>
                  <td className="py-2 pr-3 text-xs text-slate-500">
                    {new Date(t.updated_at).toLocaleDateString("en-GB")}
                    {t.creator_name && <span className="block">by {t.creator_name}</span>}
                  </td>
                  <td className="py-2 text-right">
                    {confirmId === t.id ? (
                      <span className="inline-flex items-center gap-1">
                        <span className="text-xs text-slate-500">Delete?</span>
                        <button type="button" onClick={() => remove(t)} className="rounded bg-rose-600 px-2 py-0.5 text-xs text-white">Delete</button>
                        <button type="button" onClick={() => setConfirmId(null)} className="rounded px-2 py-0.5 text-xs text-slate-600 hover:bg-slate-50">Keep</button>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1">
                        <button type="button" onClick={() => open(t)} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label={`Edit ${t.name}`} title="Edit">
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button type="button" onClick={() => open(t, true)} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label={`Copy ${t.name}`} title="Copy">
                          <Copy className="h-4 w-4" />
                        </button>
                        <button type="button" onClick={() => setConfirmId(t.id)} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-rose-600" aria-label={`Delete ${t.name}`} title="Delete">
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editing && taskLimit !== null && (
        <TemplateEditor
          initial={editing}
          taskLimit={taskLimit}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void load();
          }}
        />
      )}
    </div>
  );
}
