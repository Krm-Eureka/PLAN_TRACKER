"use client";

import "@xyflow/react/dist/style.css";
import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  Controls,
  Handle,
  MiniMap,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  applyNodeChanges,
  type Connection,
  type Edge,
  type FinalConnectionState,
  type Node,
  type NodeChange,
  type NodeProps,
} from "@xyflow/react";
import { FolderKanban, Pencil, Users } from "lucide-react";
import { ASSIGNABLE_NODE_TYPES, ORG_NODE_LABEL, ORG_RANKS, ORG_RANK_SHORT, type OrgRank } from "@/constants/org";
import { showToast } from "@/utils/toast";
import { ORG_BOX, connectionProblem, resolveLayout } from "@/utils/orgLayout";
import type { OrgNode, OrgPosition, OrgState } from "@/utils/orgChanges";
import { OrgExportButtons } from "./OrgExportButtons";
import { personDisplayName, type OrgViewPerson } from "./types";

const TYPE_BADGE: Record<string, string> = {
  COMPANY: "bg-slate-900 text-white",
  DIVISION: "bg-sky-50 text-sky-700 border border-sky-200",
  DEPARTMENT: "bg-emerald-50 text-emerald-700 border border-emerald-200",
  TEAM: "bg-amber-50 text-amber-700 border border-amber-200",
};

type PersonDrag = { id: string; name: string; from: string; x: number; y: number; over: string | null };

/** ลากคนข้ามกล่องบน canvas — เขียนเอง เพราะไลบรารีลากวางทั่วไปใช้ไม่ได้เมื่อ canvas ถูกซูม/เลื่อน */
const PeopleDragContext = createContext<{
  editing: boolean;
  drag: PersonDrag | null;
  start: (e: React.PointerEvent, person: { id: string; name: string }, from: string) => void;
}>({ editing: false, drag: null, start: () => {} });

type OrgFlowData = {
  node: OrgNode;
  headName: string | null;
  members: OrgViewPerson[];
  stats: OrgBoxStats | undefined;
  editing: boolean;
  highlighted: boolean;
  dimmed: boolean;
  hasIssue: boolean;
  expanded: boolean;
  onToggle: (id: string) => void;
  onEdit: (id: string) => void;
  onOpenPeople?: (id: string) => void;
};
type OrgBoxStats = { people: number; active_projects: number; ranks?: Record<OrgRank, number> };
type OrgFlowNode = Node<OrgFlowData, "org">;

const OrgBox = memo(function OrgBox({ data }: NodeProps<OrgFlowNode>) {
  const { node: n, headName, members, stats, editing, highlighted, dimmed, hasIssue, expanded, onToggle, onEdit, onOpenPeople } = data;
  // จำนวนคนแต่ละระดับ (ไม่นับ Manager ซึ่งแสดงเป็นหัวหน้าแล้ว) เช่น "Asst 1 · TL 3 · Member 12"
  const rankLine = stats?.ranks
    ? ORG_RANKS.filter((r) => r !== "MANAGER" && stats.ranks![r] > 0)
        .map((r) => `${ORG_RANK_SHORT[r]} ${stats.ranks![r]}`)
        .join(" · ")
    : "";
  const dnd = useContext(PeopleDragContext);
  const assignable = ASSIGNABLE_NODE_TYPES.includes(n.node_type);
  const isDropTarget = !!dnd.drag && dnd.drag.over === n.department_id;

  return (
    <div
      data-org-drop={assignable && n.is_active ? n.department_id : undefined}
      data-testid={`org-box-${n.name}`}
      onDoubleClick={() => editing && onEdit(n.department_id)}
      className={`overflow-hidden rounded-lg border bg-white shadow-sm transition-opacity ${
        hasIssue ? "border-rose-400 ring-2 ring-rose-200" : isDropTarget ? "border-emerald-500 ring-2 ring-emerald-200" : highlighted ? "border-emerald-400 ring-2 ring-emerald-100" : "border-slate-200"
      } ${dimmed ? "opacity-30" : n.is_active ? "" : "opacity-60"}`}
      style={{ width: ORG_BOX.width, minHeight: ORG_BOX.height }}
    >
      <Handle type="target" position={Position.Top} isConnectable={editing} className="!h-2.5 !w-2.5 !bg-slate-400" />
      <div className="h-1.5" style={{ background: n.color || "#cbd5e1" }} aria-hidden />
      <div className="space-y-1 px-3 py-2">
        <div className="flex items-start justify-between gap-2">
          <span className="text-sm font-semibold leading-tight text-slate-800">{n.name}</span>
          <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${TYPE_BADGE[n.node_type] ?? ""}`}>{ORG_NODE_LABEL[n.node_type]}</span>
        </div>
        <div className="truncate text-xs text-slate-500">{headName ? `Head: ${headName}` : n.is_active ? " " : "Turned off"}</div>
        <div className="flex items-center gap-3 text-xs text-slate-500">
          {assignable && (
            <button
              type="button"
              className="nodrag inline-flex items-center gap-1 hover:text-slate-800"
              onClick={() => onToggle(n.department_id)}
              aria-expanded={expanded}
              aria-label={`${expanded ? "Hide" : "Show"} people in ${n.name}`}
            >
              <Users className="h-3.5 w-3.5" /> {members.length}
            </button>
          )}
          {!!stats?.active_projects && (
            <span className="inline-flex items-center gap-1" title="Active projects">
              <FolderKanban className="h-3.5 w-3.5" /> {stats.active_projects}
            </span>
          )}
          {editing && (
            <button type="button" className="nodrag ml-auto hover:text-emerald-700" onClick={() => onEdit(n.department_id)} aria-label={`Edit ${n.name}`}>
              <Pencil className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        {assignable && (rankLine || onOpenPeople) && (
          <div className="flex items-center gap-2 text-[11px] text-slate-500">
            {rankLine && <span className="truncate" data-testid={`org-ranks-${n.name}`}>{rankLine}</span>}
            {onOpenPeople && (
              <button
                type="button"
                className="nodrag ml-auto shrink-0 font-medium text-emerald-700 hover:underline"
                onClick={() => onOpenPeople(n.department_id)}
                aria-label={`View people in ${n.name}`}
              >
                View people →
              </button>
            )}
          </div>
        )}
        {assignable && expanded && (
          <ul className="nodrag nowheel max-h-48 space-y-1 overflow-y-auto pt-1">
            {members.map((p) => (
              <li
                key={p.id}
                onPointerDown={editing ? (e) => dnd.start(e, { id: p.id, name: personDisplayName(p) }, n.department_id) : undefined}
                className={`flex items-center gap-1.5 rounded border border-slate-100 bg-slate-50 px-1.5 py-1 text-[11px] text-slate-700 ${editing ? "cursor-grab select-none" : ""} ${
                  dnd.drag?.id === p.id ? "opacity-40" : ""
                }`}
                data-testid={`org-person-${p.id}`}
              >
                <span className="truncate font-medium">{personDisplayName(p)}</span>
                {!p.active && <span className="text-amber-600">(pending)</span>}
                {n.head_user_id === p.id && <span className="ml-auto text-emerald-700">Head</span>}
              </li>
            ))}
            {!members.length && <li className="text-[11px] text-slate-400">No one here yet</li>}
          </ul>
        )}
      </div>
      <Handle type="source" position={Position.Bottom} isConnectable={editing} className="!h-2.5 !w-2.5 !bg-slate-400" />
    </div>
  );
});

const nodeTypes = { org: OrgBox };

export type OrgCanvasProps = {
  state: OrgState;
  people: OrgViewPerson[];
  stats: Record<string, OrgBoxStats>;
  editing: boolean;
  query: string;
  highlight: Set<string>;
  onEditNode: (id: string) => void;
  onSetParent: (childId: string, parentId: string | null) => void;
  onMoveNodes: (positions: OrgPosition[]) => void;
  onMovePerson: (userId: string, toDepartmentId: string) => void;
  /** เปิดผังบุคลากรของแผนกนี้ */
  onOpenPeople?: (departmentId: string) => void;
};

function OrgCanvasInner({ state, people, stats, editing, query, highlight, onEditNode, onSetParent, onMoveNodes, onMovePerson, onOpenPeople }: OrgCanvasProps) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [drag, setDrag] = useState<PersonDrag | null>(null);
  const dragRef = useRef<PersonDrag | null>(null);

  const personById = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const membersOf = useMemo(() => {
    const m = new Map<string, OrgViewPerson[]>();
    for (const p of state.people) {
      const full = personById.get(p.id);
      if (!p.department_id || !full) continue;
      m.set(p.department_id, [...(m.get(p.department_id) ?? []), full]);
    }
    return m;
  }, [state.people, personById]);

  // ค้นหา: เน้นกล่องที่ชื่อหรือคนในกล่องตรง ส่วนที่เหลือจางลง
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return null;
    return new Set(
      state.nodes
        .filter(
          (n) =>
            n.name.toLowerCase().includes(q) ||
            (membersOf.get(n.department_id) ?? []).some((p) => `${personDisplayName(p)} ${p.name_th} ${p.position ?? ""}`.toLowerCase().includes(q))
        )
        .map((n) => n.department_id)
    );
  }, [query, state.nodes, membersOf]);

  const toggle = useCallback((id: string) => {
    setExpanded((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const computed = useMemo<OrgFlowNode[]>(() => {
    const pos = resolveLayout(state.nodes);
    return state.nodes.map((n) => ({
      id: n.department_id,
      type: "org",
      position: pos.get(n.department_id) ?? { x: 0, y: 0 },
      draggable: editing,
      deletable: false,
      connectable: editing,
      data: {
        node: n,
        headName: n.head_user_id && personById.get(n.head_user_id) ? personDisplayName(personById.get(n.head_user_id)!) : null,
        members: membersOf.get(n.department_id) ?? [],
        stats: stats[n.department_id],
        editing,
        highlighted: !!matches?.has(n.department_id),
        dimmed: !!matches && !matches.has(n.department_id),
        hasIssue: highlight.has(n.department_id),
        expanded: expanded.has(n.department_id),
        onToggle: toggle,
        onEdit: onEditNode,
        onOpenPeople,
      },
    }));
  }, [state.nodes, editing, personById, membersOf, stats, matches, highlight, expanded, toggle, onEditNode, onOpenPeople]);

  // ตำแหน่งระหว่างลาก เก็บไว้ในเครื่องก่อน แล้วค่อยส่งเข้า draft ตอนปล่อย
  const [nodes, setNodes] = useState<OrgFlowNode[]>(computed);
  useEffect(() => setNodes(computed), [computed]);
  const onNodesChange = useCallback((changes: NodeChange<OrgFlowNode>[]) => setNodes((ns) => applyNodeChanges(changes, ns)), []);

  const edges = useMemo<Edge[]>(() => {
    const ids = new Set(state.nodes.map((n) => n.department_id));
    return state.nodes
      .filter((n) => n.parent_department_id && ids.has(n.parent_department_id))
      .map((n) => ({
        id: `edge:${n.department_id}`,
        source: n.parent_department_id as string,
        target: n.department_id,
        type: "smoothstep",
        deletable: editing,
        style: { stroke: "#94a3b8", strokeWidth: 1.5 },
      }));
  }, [state.nodes, editing]);

  const isValidConnection = useCallback(
    (c: Connection | Edge) => !!c.source && !!c.target && connectionProblem(state.nodes, c.source, c.target) === null,
    [state.nodes]
  );
  const onConnect = useCallback((c: Connection) => c.source && c.target && onSetParent(c.target, c.source), [onSetParent]);
  const onConnectEnd = useCallback(
    (_e: MouseEvent | TouchEvent, cs: FinalConnectionState) => {
      if (cs.isValid || !cs.fromNode || !cs.toNode || cs.fromNode.id === cs.toNode.id) return;
      // เริ่มลากจากจุดล่าง = จากแม่ไปลูก; จากจุดบน = จากลูกไปแม่
      const fromSource = cs.fromHandle?.type !== "target";
      const parent = fromSource ? cs.fromNode.id : cs.toNode.id;
      const child = fromSource ? cs.toNode.id : cs.fromNode.id;
      const why = connectionProblem(state.nodes, parent, child);
      if (why && why !== "Already connected") showToast.warning("Cannot connect", why);
    },
    [state.nodes]
  );
  const onEdgesDelete = useCallback((deleted: Edge[]) => deleted.forEach((e) => onSetParent(e.target, null)), [onSetParent]);
  const onNodeDragStop = useCallback(
    (_e: unknown, _n: OrgFlowNode, dragged: OrgFlowNode[]) =>
      onMoveNodes(dragged.map((d) => ({ department_id: d.id, x: Math.round(d.position.x), y: Math.round(d.position.y) }))),
    [onMoveNodes]
  );

  // ---- ลากคน ----
  const dropTargetAt = (x: number, y: number): string | null => {
    for (const el of document.elementsFromPoint(x, y)) {
      const id = (el as HTMLElement).closest?.("[data-org-drop]")?.getAttribute("data-org-drop");
      if (id) return id;
    }
    return null;
  };
  const startPersonDrag = useCallback((e: React.PointerEvent, person: { id: string; name: string }, from: string) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const d: PersonDrag = { ...person, from, x: e.clientX, y: e.clientY, over: null };
    dragRef.current = d;
    setDrag(d);
  }, []);
  // ผูก listener ครั้งเดียวต่อการลากหนึ่งครั้ง (ค่าล่าสุดอ่านจาก dragRef)
  const dragging = drag !== null;
  useEffect(() => {
    if (!dragging) return;
    const move = (e: PointerEvent) => {
      const cur = dragRef.current;
      if (!cur) return;
      const next = { ...cur, x: e.clientX, y: e.clientY, over: dropTargetAt(e.clientX, e.clientY) };
      dragRef.current = next;
      setDrag(next);
    };
    const end = (e: PointerEvent) => {
      const cur = dragRef.current;
      dragRef.current = null;
      setDrag(null);
      const to = cur && e.type === "pointerup" ? dropTargetAt(e.clientX, e.clientY) : null;
      if (cur && to && to !== cur.from) onMovePerson(cur.id, to);
    };
    const cancel = (e: KeyboardEvent) => e.key === "Escape" && end(new PointerEvent("pointercancel"));
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    window.addEventListener("keydown", cancel);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("keydown", cancel);
    };
  }, [dragging, onMovePerson]);

  const dndValue = useMemo(() => ({ editing, drag, start: startPersonDrag }), [editing, drag, startPersonDrag]);

  return (
    <PeopleDragContext.Provider value={dndValue}>
      <div className="h-[70vh] min-h-[480px] rounded-xl border border-slate-200 bg-slate-50" data-testid="org-canvas">
        <ReactFlow<OrgFlowNode, Edge>
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodesChange={onNodesChange}
          onConnect={onConnect}
          onConnectEnd={onConnectEnd}
          isValidConnection={isValidConnection}
          onEdgesDelete={onEdgesDelete}
          onNodeDragStop={onNodeDragStop}
          nodesDraggable={editing}
          nodesConnectable={editing}
          edgesFocusable={editing}
          elementsSelectable
          deleteKeyCode={editing ? ["Delete", "Backspace"] : null}
          panOnDrag={!drag}
          fitView
          fitViewOptions={{ padding: 0.15 }}
          minZoom={0.1}
          maxZoom={2}
          proOptions={{ hideAttribution: true }}
        >
          <Background gap={20} color="#cbd5e1" />
          <Controls showInteractive={false} />
          <MiniMap pannable zoomable nodeColor={(n) => (n as OrgFlowNode).data.node.color || "#cbd5e1"} ariaLabel="Org chart overview" />
          <Panel position="top-right">
            <OrgExportButtons />
          </Panel>
          {editing && (
            <Panel position="bottom-center" className="rounded-md bg-white/90 px-2 py-1 text-[11px] text-slate-500 shadow-sm">
              Drag from a unit&apos;s bottom dot to another unit to put it inside · select a line and press Delete to move a unit to the top · drag a name onto another
              unit to move the person
            </Panel>
          )}
        </ReactFlow>
      </div>
      {drag && (
        <div
          className="pointer-events-none fixed z-[60] rounded-md border border-emerald-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 shadow-lg"
          style={{ left: drag.x + 12, top: drag.y + 12 }}
          aria-hidden
        >
          {drag.name}
        </div>
      )}
    </PeopleDragContext.Provider>
  );
}

/** ผังองค์กรแบบ canvas (โหลดเฉพาะตอนเลือกมุมมอง Chart) */
export function OrgCanvas(props: OrgCanvasProps) {
  return (
    <ReactFlowProvider>
      <OrgCanvasInner {...props} />
    </ReactFlowProvider>
  );
}
