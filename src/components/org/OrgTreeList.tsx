"use client";

import { useMemo, useState } from "react";
import { DragDropContext, Draggable, Droppable, type DropResult } from "@hello-pangea/dnd";
import { ChevronDown, ChevronRight, FolderKanban, GripVertical, Pencil, Plus, Users } from "lucide-react";
import { ASSIGNABLE_NODE_TYPES, ORG_NODE_LABEL } from "@/constants/org";
import type { OrgNode, OrgState } from "@/utils/orgChanges";
import { personDisplayName, type OrgViewPerson } from "./types";

const TYPE_BADGE: Record<string, string> = {
  COMPANY: "bg-slate-900 text-white",
  DIVISION: "bg-sky-50 text-sky-700 border border-sky-200",
  DEPARTMENT: "bg-emerald-50 text-emerald-700 border border-emerald-200",
  TEAM: "bg-amber-50 text-amber-700 border border-amber-200",
};

/**
 * ผังองค์กรแบบต้นไม้ (ใช้ได้ทั้งมือถือและจอใหญ่)
 * โหมดแก้ไข: ลากคนข้ามแผนก/ทีมได้ และมีปุ่มแก้ไข / เพิ่มหน่วยย่อยในแต่ละแถว
 */
export function OrgTreeList({
  state,
  people,
  stats,
  editing,
  query,
  highlight,
  onEditNode,
  onAddChild,
  onMovePerson,
}: {
  state: OrgState;
  /** รายละเอียดคน (ตำแหน่ง ชื่อ) จาก API */
  people: OrgViewPerson[];
  stats: Record<string, { people: number; active_projects: number }>;
  editing: boolean;
  query: string;
  /** หน่วยที่มีปัญหา (ไฮไลต์สีแดง) */
  highlight: Set<string>;
  onEditNode: (id: string) => void;
  onAddChild: (parentId: string) => void;
  onMovePerson: (userId: string, toDepartmentId: string) => void;
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [openPeople, setOpenPeople] = useState<Set<string>>(new Set());

  const personById = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const nodeIds = useMemo(() => new Set(state.nodes.map((n) => n.department_id)), [state.nodes]);

  const children = useMemo(() => {
    const m = new Map<string | null, OrgNode[]>();
    for (const n of state.nodes) {
      // แม่ที่ไม่มีอยู่ (ข้อมูลผิด) → แสดงไว้ระดับบนสุด
      const key = n.parent_department_id && nodeIds.has(n.parent_department_id) ? n.parent_department_id : null;
      m.set(key, [...(m.get(key) ?? []), n]);
    }
    for (const list of m.values()) list.sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
    return m;
  }, [state.nodes, nodeIds]);

  const membersOf = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const p of state.people) {
      if (!p.department_id) continue;
      m.set(p.department_id, [...(m.get(p.department_id) ?? []), p.id]);
    }
    return m;
  }, [state.people]);

  // ค้นหา: แสดงหน่วยที่ชื่อ/คนตรง พร้อมบรรพบุรุษ
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return null;
    const parentOf = new Map(state.nodes.map((n) => [n.department_id, n.parent_department_id]));
    const show = new Set<string>();
    for (const n of state.nodes) {
      const peopleHit = (membersOf.get(n.department_id) ?? []).some((id) => {
        const p = personById.get(id);
        return p && `${personDisplayName(p)} ${p.name_th} ${p.position ?? ""}`.toLowerCase().includes(q);
      });
      if (n.name.toLowerCase().includes(q) || peopleHit) {
        let cur: string | null | undefined = n.department_id;
        const guard = new Set<string>();
        while (cur && !guard.has(cur)) {
          guard.add(cur);
          show.add(cur);
          cur = parentOf.get(cur);
        }
      }
    }
    return show;
  }, [query, state.nodes, membersOf, personById]);

  const toggle = (set: Set<string>, id: string) => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  };

  const onDragEnd = (r: DropResult) => {
    if (!r.destination || r.destination.droppableId === r.source.droppableId) return;
    onMovePerson(r.draggableId, r.destination.droppableId);
  };

  const renderNode = (n: OrgNode, depth: number) => {
    if (visible && !visible.has(n.department_id)) return null;
    const kids = children.get(n.department_id) ?? [];
    const members = membersOf.get(n.department_id) ?? [];
    const isCollapsed = collapsed.has(n.department_id) && !visible;
    const peopleOpen = openPeople.has(n.department_id) || !!visible || editing;
    const head = n.head_user_id ? personById.get(n.head_user_id) : null;
    const assignable = ASSIGNABLE_NODE_TYPES.includes(n.node_type);
    const s = stats[n.department_id];

    return (
      <li key={n.department_id} className="space-y-1">
        <div
          className={`flex flex-wrap items-center gap-2 rounded-lg border bg-white px-2.5 py-2 ${
            highlight.has(n.department_id) ? "border-rose-300 ring-1 ring-rose-200" : "border-slate-200"
          } ${n.is_active ? "" : "opacity-60"}`}
          style={{ marginLeft: depth * 20 }}
          data-testid={`org-node-${n.name}`}
        >
          <button
            type="button"
            onClick={() => setCollapsed((c) => toggle(c, n.department_id))}
            disabled={!kids.length}
            aria-label={isCollapsed ? `Expand ${n.name}` : `Collapse ${n.name}`}
            className="text-slate-400 disabled:invisible"
          >
            {isCollapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
          <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: n.color || "#cbd5e1" }} aria-hidden />
          <span className="font-medium text-slate-800">{n.name}</span>
          <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${TYPE_BADGE[n.node_type] ?? ""}`}>
            {ORG_NODE_LABEL[n.node_type]}
          </span>
          {!n.is_active && <span className="text-[11px] text-slate-500">(off)</span>}
          {head && <span className="text-xs text-slate-500">Head: {personDisplayName(head)}</span>}
          <span className="ml-auto flex items-center gap-3 text-xs text-slate-500">
            {assignable && (
              <button
                type="button"
                onClick={() => setOpenPeople((o) => toggle(o, n.department_id))}
                className="inline-flex items-center gap-1 hover:text-slate-800"
                aria-expanded={peopleOpen}
              >
                <Users className="h-3.5 w-3.5" /> {members.length}
              </button>
            )}
            {s && s.active_projects > 0 && (
              <span className="inline-flex items-center gap-1" title="Active projects">
                <FolderKanban className="h-3.5 w-3.5" /> {s.active_projects}
              </span>
            )}
            {editing && (
              <>
                <button type="button" onClick={() => onAddChild(n.department_id)} className="hover:text-emerald-700" aria-label={`Add a unit under ${n.name}`}>
                  <Plus className="h-4 w-4" />
                </button>
                <button type="button" onClick={() => onEditNode(n.department_id)} className="hover:text-emerald-700" aria-label={`Edit ${n.name}`}>
                  <Pencil className="h-4 w-4" />
                </button>
              </>
            )}
          </span>
        </div>

        {assignable && peopleOpen && (
          <Droppable droppableId={n.department_id} isDropDisabled={!editing || !n.is_active}>
            {(drop, snap) => (
              <ul
                ref={drop.innerRef}
                {...drop.droppableProps}
                className={`min-h-[8px] space-y-1 rounded-md ${snap.isDraggingOver ? "bg-emerald-50" : ""}`}
                style={{ marginLeft: depth * 20 + 28 }}
              >
                {members.map((id, index) => {
                  const p = personById.get(id);
                  if (!p) return null;
                  return (
                    <Draggable key={id} draggableId={id} index={index} isDragDisabled={!editing}>
                      {(drag) => (
                        <li
                          ref={drag.innerRef}
                          {...drag.draggableProps}
                          {...drag.dragHandleProps}
                          className="flex items-center gap-2 rounded-md border border-slate-100 bg-slate-50 px-2 py-1 text-xs text-slate-700"
                        >
                          {editing && <GripVertical className="h-3.5 w-3.5 text-slate-400" aria-hidden />}
                          <span className="font-medium">{personDisplayName(p)}</span>
                          {p.position && <span className="text-slate-400">{p.position}</span>}
                          {!p.active && <span className="text-amber-600">(pending)</span>}
                          {n.head_user_id === p.id && <span className="ml-auto text-emerald-700">Head</span>}
                        </li>
                      )}
                    </Draggable>
                  );
                })}
                {drop.placeholder}
                {members.length === 0 && <li className="px-2 py-1 text-[11px] text-slate-400">No one here yet</li>}
              </ul>
            )}
          </Droppable>
        )}

        {!isCollapsed && kids.length > 0 && <ul className="space-y-1">{kids.map((k) => renderNode(k, depth + 1))}</ul>}
      </li>
    );
  };

  const roots = children.get(null) ?? [];
  return (
    <DragDropContext onDragEnd={onDragEnd}>
      {roots.length === 0 ? (
        <p className="py-8 text-center text-sm text-slate-400">No units yet</p>
      ) : (
        <ul className="space-y-1" aria-label="Organization chart">
          {roots.map((n) => renderNode(n, 0))}
        </ul>
      )}
    </DragDropContext>
  );
}
