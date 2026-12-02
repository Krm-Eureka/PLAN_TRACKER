"use client";

import { useCallback, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { AlertTriangle, LayoutGrid, ListTree, Pencil, RotateCcw, Search, Undo2, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/axios";
import { showToast } from "@/utils/toast";
import { useOrgDraft } from "@/hooks/useOrgDraft";
import { useUrlFilters } from "@/hooks/useUrlFilters";
import type { OrgOp, OrgPosition } from "@/utils/orgChanges";
import { OrgTreeList } from "./OrgTreeList";
import { OrgNodeEditor, type EditorTarget } from "./OrgNodeEditor";
import { OrgChangeSummaryModal } from "./OrgChangeSummaryModal";
import { toOrgState, type OrgViewData } from "./types";

// canvas (React Flow) โหลดเฉพาะตอนเลือกมุมมอง Chart — มุมมอง Tree ไม่ต้องโหลดไลบรารีนี้
const OrgCanvas = dynamic(() => import("./OrgCanvas").then((m) => m.OrgCanvas), {
  ssr: false,
  loading: () => <div className="flex h-[70vh] min-h-[480px] items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-400">Loading chart…</div>,
});
const VIEW_KEYS = ["view"] as const;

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
  const [{ view: viewParam }, setUrl] = useUrlFilters(VIEW_KEYS);
  const mode = viewParam === "chart" ? "chart" : "tree";

  const stats = useMemo(() => Object.fromEntries(view.nodes.map((n) => [n.department_id, n.stats])), [view.nodes]);
  const highlight = useMemo(() => new Set(draft.issues.map((i) => i.subject).filter((s): s is string => !!s)), [draft.issues]);

  const { push } = draft;
  const setParent = useCallback((department_id: string, parent: string | null) => push({ op: "move_node", department_id, parent }), [push]);
  const moveNodes = useCallback((positions: OrgPosition[]) => {
    if (positions.length) push({ op: "set_layout", positions });
  }, [push]);
  const movePerson = useCallback((user_id: string, department_id: string) => push({ op: "move_person", user_id, department_id }), [push]);
  const editNode = useCallback((id: string) => setEditor({ mode: "edit", id }), []);
  const hasSavedLayout = draft.state.nodes.some((n) => n.layout_x != null || n.layout_y != null);
  // จัดอัตโนมัติใหม่ = ล้างตำแหน่งที่บันทึกไว้ทั้งหมด
  const autoArrange = () =>
    moveNodes(draft.state.nodes.filter((n) => n.layout_x != null || n.layout_y != null).map((n) => ({ department_id: n.department_id, x: null, y: null })));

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
        <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5" role="group" aria-label="View">
          {(
            [
              ["tree", "Tree", ListTree],
              ["chart", "Chart", LayoutGrid],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => setUrl({ view: key === "chart" ? "chart" : "" })}
              aria-pressed={mode === key}
              className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium ${mode === key ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}
            >
              <Icon className="h-3.5 w-3.5" /> {label}
            </button>
          ))}
        </div>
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
              {mode === "chart" && (
                <Button type="button" variant="outline" size="sm" onClick={autoArrange} disabled={!hasSavedLayout} className="gap-1.5">
                  <Wand2 className="h-4 w-4" /> Auto-arrange
                </Button>
              )}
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
      {editing && mode === "tree" && (
        <p className="text-xs text-slate-500">Drag people between departments or teams. Nothing is saved until you press Review &amp; save.</p>
      )}

      {mode === "chart" ? (
        <OrgCanvas
          state={draft.state}
          people={view.people}
          stats={stats}
          editing={editing}
          query={query}
          highlight={highlight}
          onEditNode={editNode}
          onSetParent={setParent}
          onMoveNodes={moveNodes}
          onMovePerson={movePerson}
        />
      ) : (
        <OrgTreeList
          state={draft.state}
          people={view.people}
          stats={stats}
          editing={editing}
          query={query}
          highlight={highlight}
          onEditNode={editNode}
          onAddChild={(parent) => setEditor({ mode: "create", parent })}
          onMovePerson={movePerson}
        />
      )}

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
