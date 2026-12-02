"use client";

import { useCallback, useMemo, useState } from "react";
import { AlertTriangle, Pencil, RotateCcw, Search, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/axios";
import { showToast } from "@/utils/toast";
import { useOrgDraft } from "@/hooks/useOrgDraft";
import type { OrgOp } from "@/utils/orgChanges";
import { OrgTreeList } from "./OrgTreeList";
import { OrgNodeEditor, type EditorTarget } from "./OrgNodeEditor";
import { OrgChangeSummaryModal } from "./OrgChangeSummaryModal";
import { toOrgState, type OrgViewData } from "./types";

/**
 * หน้าผังองค์กร: เปิดมาเป็นโหมดดูเสมอ; ผู้มีสิทธิ์กด Edit → แก้แบบ draft (Undo/Reset) → ตรวจทาน + เหตุผล → บันทึกครั้งเดียว
 * กติกาตรวจทันทีด้วยฟังก์ชันเดียวกับ server (src/utils/orgChanges.ts)
 */
export function OrgChart({ initial }: { initial: OrgViewData }) {
  const [view, setView] = useState(initial);
  const base = useMemo(() => toOrgState(view), [view]);
  const draft = useOrgDraft(base);
  const [editing, setEditing] = useState(false);
  const [query, setQuery] = useState("");
  const [editor, setEditor] = useState<EditorTarget | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");

  const stats = useMemo(() => Object.fromEntries(view.nodes.map((n) => [n.department_id, n.stats])), [view.nodes]);
  const highlight = useMemo(() => new Set(draft.issues.map((i) => i.subject).filter((s): s is string => !!s)), [draft.issues]);

  const reload = useCallback(async () => {
    const res = await api.get("/api/org");
    setView(res.data as OrgViewData);
  }, []);

  const stopEditing = () => {
    if (draft.dirty && !window.confirm("Discard your unsaved changes?")) return;
    draft.reset();
    setEditing(false);
  };

  const save = async (reason: string) => {
    if (saving) return;
    setSaving(true);
    setSaveError("");
    try {
      const res = await api.post("/api/org/changes", { reason, ops: draft.ops as OrgOp[] });
      showToast.success("Org chart saved", `${res.data.changes.length} change(s)`);
      draft.reset();
      setReviewing(false);
      setEditing(false);
      await reload();
    } catch (e: unknown) {
      const err = e as { response?: { status?: number; data?: { message?: string } } };
      if (err.response?.status === 409) {
        setSaveError("Someone else changed the org chart. Your draft was kept — reload the page to start again from the latest version.");
      } else {
        setSaveError(err.response?.data?.message || "Could not save the org chart");
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search a unit or person"
            aria-label="Search the org chart"
            className="h-9 w-full rounded-md border border-slate-200 bg-white pl-7 pr-2 text-sm"
          />
        </div>
        {view.can_edit &&
          (editing ? (
            <>
              <Button type="button" variant="outline" size="sm" onClick={() => setEditor({ mode: "create", parent: null })}>
                Add unit
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={draft.undo} disabled={!draft.dirty} aria-label="Undo">
                <Undo2 className="h-4 w-4" />
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={draft.reset} disabled={!draft.dirty} aria-label="Reset">
                <RotateCcw className="h-4 w-4" />
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={stopEditing}>
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setSaveError("");
                  setReviewing(true);
                }}
                disabled={!draft.changes.length || draft.issues.length > 0}
                className="bg-emerald-600 text-white hover:bg-emerald-700"
              >
                Review &amp; save ({draft.changes.length})
              </Button>
            </>
          ) : (
            <Button type="button" size="sm" onClick={() => setEditing(true)} className="gap-1.5 bg-slate-900 text-white hover:bg-slate-800">
              <Pencil className="h-4 w-4" /> Edit
            </Button>
          ))}
      </div>

      {editing && draft.issues.length > 0 && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700" role="alert">
          <p className="flex items-center gap-1.5 font-medium">
            <AlertTriangle className="h-4 w-4" /> Fix these before saving
          </p>
          <ul className="mt-1 list-disc pl-5">
            {draft.issues.map((i, k) => (
              <li key={`${i.code}-${k}`}>{i.message}</li>
            ))}
          </ul>
        </div>
      )}
      {editing && <p className="text-xs text-slate-500">Drag people between departments or teams. Nothing is saved until you press Review &amp; save.</p>}

      <OrgTreeList
        state={draft.state}
        people={view.people}
        stats={stats}
        editing={editing}
        query={query}
        highlight={highlight}
        onEditNode={(id) => setEditor({ mode: "edit", id })}
        onAddChild={(parent) => setEditor({ mode: "create", parent })}
        onMovePerson={(user_id, department_id) => draft.push({ op: "move_person", user_id, department_id })}
      />

      {editor && (
        <OrgNodeEditor
          target={editor}
          state={draft.state}
          people={view.people}
          newTempId={draft.newTempId}
          onApply={(ops) => draft.push(...ops)}
          onClose={() => setEditor(null)}
        />
      )}
      {reviewing && (
        <OrgChangeSummaryModal changes={draft.changes} saving={saving} error={saveError} onConfirm={save} onClose={() => setReviewing(false)} />
      )}
    </div>
  );
}
