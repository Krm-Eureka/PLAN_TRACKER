"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { AlertTriangle, ChevronRight, LayoutGrid, List, ListTree, Network, Pencil, RotateCcw, Search, Undo2, Users, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/axios";
import { showToast } from "@/utils/toast";
import { useOrgDraft } from "@/hooks/useOrgDraft";
import { useUrlFilters } from "@/hooks/useUrlFilters";
import type { OrgOp, OrgPosition } from "@/utils/orgChanges";
import type { OrgRank } from "@/constants/org";
import { buildPeopleTree, departmentScopeOf } from "@/utils/orgPeople";
import { PersonDrawer } from "./people/PersonDrawer";
import { UnassignedPanel } from "./people/UnassignedPanel";
import { PeopleList } from "./people/PeopleList";
import { OrgTreeList } from "./OrgTreeList";
import { OrgNodeEditor, type EditorTarget } from "./OrgNodeEditor";
import { OrgChangeSummaryModal } from "./OrgChangeSummaryModal";
import { toOrgState, type OrgViewData } from "./types";

// canvas (React Flow) โหลดเฉพาะตอนเลือกมุมมอง Chart — มุมมอง Tree ไม่ต้องโหลดไลบรารีนี้
const OrgCanvas = dynamic(() => import("./OrgCanvas").then((m) => m.OrgCanvas), {
  ssr: false,
  loading: () => <div className="flex h-[70vh] min-h-[480px] items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-400">Loading chart…</div>,
});
const PeopleCanvas = dynamic(() => import("./people/PeopleCanvas").then((m) => m.PeopleCanvas), {
  ssr: false,
  loading: () => <div className="flex h-[70vh] min-h-[480px] items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-400">Loading people…</div>,
});
const VIEW_KEYS = ["view", "dept"] as const;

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
  const [{ view: viewParam, dept: deptParam }, setUrl] = useUrlFilters(VIEW_KEYS);
  const mode = viewParam === "chart" ? "chart" : viewParam === "people" ? "people" : "tree";
  const [selectedPerson, setSelectedPerson] = useState<string | null>(null);
  // ผังบุคลากร: canvas บนจอใหญ่, รายการบนมือถือ (ผู้ใช้สลับเองได้)
  const [peopleLayout, setPeopleLayout] = useState<"canvas" | "list">("canvas");
  useEffect(() => {
    if (window.matchMedia("(max-width: 767px)").matches) setPeopleLayout("list");
  }, []);

  // แผนกที่เลือกดูผังคนได้ = ขอบเขตแผนก (DEPARTMENT ที่ใกล้ที่สุด หรือ TEAM บนสุด) ที่ยังใช้งาน
  const scopes = useMemo(() => {
    const ids = new Set<string>();
    for (const n of draft.state.nodes) {
      if (!n.is_active || (n.node_type !== "DEPARTMENT" && n.node_type !== "TEAM")) continue;
      const s = departmentScopeOf(draft.state.nodes, n.department_id);
      if (s) ids.add(s);
    }
    return draft.state.nodes.filter((n) => ids.has(n.department_id)).sort((a, b) => a.name.localeCompare(b.name));
  }, [draft.state.nodes]);
  const scopeId = mode === "people" ? (scopes.some((n) => n.department_id === deptParam) ? deptParam : (scopes[0]?.department_id ?? "")) : "";
  const breadcrumb = useMemo(() => {
    const byId = new Map(draft.state.nodes.map((n) => [n.department_id, n]));
    const out = [];
    const seen = new Set<string>();
    for (let cur = byId.get(scopeId); cur && !seen.has(cur.department_id); cur = cur.parent_department_id ? byId.get(cur.parent_department_id) : undefined) {
      seen.add(cur.department_id);
      out.unshift(cur);
    }
    return out;
  }, [draft.state.nodes, scopeId]);
  const peopleTree = useMemo(() => (scopeId ? buildPeopleTree(draft.state.nodes, draft.state.people, scopeId) : null), [draft.state.nodes, draft.state.people, scopeId]);
  const rankedById = useMemo(() => new Map(draft.state.people.map((p) => [p.id, p])), [draft.state.people]);
  const unassigned = useMemo(
    () => (peopleTree ? peopleTree.members.map((id) => rankedById.get(id)!).filter((p) => p && !p.supervisor_id && p.org_rank !== "MANAGER") : []),
    [peopleTree, rankedById]
  );
  const openPeople = useCallback(
    (departmentId: string) => {
      setSelectedPerson(null);
      setUrl({ view: "people", dept: departmentScopeOf(draft.state.nodes, departmentId) ?? departmentId });
    },
    [setUrl, draft.state.nodes]
  );

  const stats = useMemo(() => Object.fromEntries(view.nodes.map((n) => [n.department_id, n.stats])), [view.nodes]);
  const highlight = useMemo(() => new Set(draft.issues.map((i) => i.subject).filter((s): s is string => !!s)), [draft.issues]);

  const { push } = draft;
  const setParent = useCallback((department_id: string, parent: string | null) => push({ op: "move_node", department_id, parent }), [push]);
  const moveNodes = useCallback((positions: OrgPosition[]) => {
    if (positions.length) push({ op: "set_layout", positions });
  }, [push]);
  const movePerson = useCallback((user_id: string, department_id: string) => push({ op: "move_person", user_id, department_id }), [push]);
  const setRank = useCallback((user_id: string, org_rank: OrgRank) => push({ op: "set_rank", user_id, org_rank }), [push]);
  const setSupervisor = useCallback((user_id: string, supervisor_id: string | null) => push({ op: "set_supervisor", user_id, supervisor_id }), [push]);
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
              ["people", "People", Users],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => setUrl({ view: key === "tree" ? "" : key, dept: key === "people" ? scopeId || deptParam : "" })}
              aria-pressed={mode === key}
              className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium ${mode === key ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}
            >
              <Icon className="h-3.5 w-3.5" /> {label}
            </button>
          ))}
        </div>
        {mode === "people" && (
          <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5" role="group" aria-label="People layout">
            {(
              [
                ["canvas", "Canvas", Network],
                ["list", "List", List],
              ] as const
            ).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                onClick={() => setPeopleLayout(key)}
                aria-pressed={peopleLayout === key}
                className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium ${peopleLayout === key ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}
              >
                <Icon className="h-3.5 w-3.5" /> {label}
              </button>
            ))}
          </div>
        )}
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
              {mode !== "people" && (
                <Button type="button" variant="outline" size="sm" onClick={() => setEditor({ mode: "create", parent: null })}>
                  Add unit
                </Button>
              )}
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

      {editing && mode === "people" && <p className="text-xs text-slate-500">Set ranks and supervisors. Nothing is saved until you press Review &amp; save.</p>}

      {mode === "people" && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1 text-slate-500">
            {breadcrumb.map((n, i) => (
              <span key={n.department_id} className="inline-flex items-center gap-1">
                {i > 0 && <ChevronRight className="h-3.5 w-3.5 text-slate-300" />}
                {n.department_id === scopeId ? (
                  <span className="font-semibold text-slate-800">{n.name}</span>
                ) : (
                  <button type="button" className="hover:text-slate-800 hover:underline" onClick={() => setUrl({ view: "chart", dept: "" })}>
                    {n.name}
                  </button>
                )}
              </span>
            ))}
          </nav>
          <select
            value={scopeId}
            onChange={(e) => openPeople(e.target.value)}
            aria-label="Department"
            className="ml-auto h-8 rounded-md border border-slate-200 bg-white px-2 text-sm"
          >
            {scopes.map((n) => (
              <option key={n.department_id} value={n.department_id}>
                {n.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {mode === "people" && editing && <UnassignedPanel people={unassigned} onSelect={setSelectedPerson} />}

      {mode === "people" ? (
        !scopeId || !peopleTree ? (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">No departments yet</div>
        ) : peopleLayout === "canvas" ? (
          <PeopleCanvas
            state={draft.state}
            people={view.people}
            scopeId={scopeId}
            editing={editing}
            query={query}
            highlight={highlight}
            selectedId={selectedPerson}
            onSelect={setSelectedPerson}
            onSetSupervisor={setSupervisor}
          />
        ) : (
          <PeopleList tree={peopleTree} ranked={rankedById} people={view.people} state={draft.state} query={query} highlight={highlight} onSelect={setSelectedPerson} />
        )
      ) : mode === "chart" ? (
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
          onOpenPeople={openPeople}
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

      {mode === "people" && selectedPerson && (
        <PersonDrawer
          personId={selectedPerson}
          state={draft.state}
          people={view.people}
          editing={editing}
          onClose={() => setSelectedPerson(null)}
          onSetRank={setRank}
          onSetSupervisor={setSupervisor}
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
