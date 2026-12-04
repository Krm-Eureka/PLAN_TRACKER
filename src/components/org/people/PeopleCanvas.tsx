"use client";

import "@xyflow/react/dist/style.css";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Background,
  Controls,
  MiniMap,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  applyNodeChanges,
  useReactFlow,
  type Connection,
  type Edge,
  type FinalConnectionState,
  type NodeChange,
} from "@xyflow/react";
import { showToast } from "@/utils/toast";
import { ORG_RANK_STYLE, isOrgRank } from "@/constants/org";
import type { OrgState } from "@/utils/orgChanges";
import { buildPeopleTree, supervisorProblem, type RankedPerson } from "@/utils/orgPeople";
import { PEOPLE_BOX, UNASSIGNED_HEADER_ID, layoutPeople } from "@/utils/orgPeopleLayout";
import { OrgExportButtons } from "../OrgExportButtons";
import { personDisplayName, type OrgViewPerson } from "../types";
import { BusEdge, type BusFlowEdge } from "./BusEdge";
import { ColumnHeader, PersonCapsule, type HeaderFlowNode, type PersonFlowNode } from "./PersonCapsule";

type FlowNode = PersonFlowNode | HeaderFlowNode;
const nodeTypes = { person: PersonCapsule, header: ColumnHeader };
const edgeTypes = { bus: BusEdge };
const LINE = { stroke: "#94a3b8", strokeWidth: 1.5 };

export type PeopleCanvasProps = {
  state: OrgState;
  people: OrgViewPerson[];
  scopeId: string;
  editing: boolean;
  query: string;
  /** id ของคนที่มีปัญหา (ขอบแดง) */
  highlight: ReadonlySet<string>;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onSetSupervisor: (userId: string, supervisorId: string | null) => void;
};

function PeopleCanvasInner({ state, people, scopeId, editing, query, highlight, selectedId, onSelect, onSetSupervisor }: PeopleCanvasProps) {
  const { setCenter, getIntersectingNodes } = useReactFlow<FlowNode, Edge>();
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const toggle = useCallback((id: string) => {
    setCollapsed((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  // OrgPerson มีฟิลด์ครบตาม RankedPerson อยู่แล้ว
  const ranked: readonly RankedPerson[] = state.people;
  const viewById = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const tree = useMemo(() => buildPeopleTree(state.nodes, ranked, scopeId), [state.nodes, ranked, scopeId]);
  const rankMap = useMemo(() => new Map(ranked.map((p) => [p.id, p])), [ranked]);
  const layout = useMemo(() => layoutPeople(tree, rankMap, collapsed), [tree, rankMap, collapsed]);
  const heads = useMemo(() => new Set(state.nodes.map((n) => n.head_user_id).filter((x): x is string => !!x)), [state.nodes]);

  const q = query.trim().toLowerCase();
  const matches = useMemo(() => {
    if (!q) return null;
    return new Set(
      tree.members.filter((id) => {
        const v = viewById.get(id);
        return `${rankMap.get(id)?.name ?? ""} ${v?.name_th ?? ""} ${v?.nickname ?? ""} ${v?.position ?? ""}`.toLowerCase().includes(q);
      })
    );
  }, [q, tree.members, viewById, rankMap]);

  const computed = useMemo<FlowNode[]>(() => {
    const out: FlowNode[] = [];
    for (const [id, pos] of layout.positions) {
      if (id === UNASSIGNED_HEADER_ID) {
        out.push({ id, type: "header", position: { x: pos.x, y: pos.y }, draggable: false, selectable: false, connectable: false, data: { label: `No supervisor (${layout.unassigned.length})` } });
        continue;
      }
      const p = rankMap.get(id);
      if (!p) continue;
      const v = viewById.get(id);
      out.push({
        id,
        type: "person",
        position: { x: pos.x, y: pos.y },
        draggable: editing,
        connectable: editing,
        deletable: false,
        data: {
          id,
          name: v ? personDisplayName(v) : p.name,
          position: v?.position ?? null,
          color: v?.color ?? null,
          rank: isOrgRank(p.org_rank) ? p.org_rank : "MEMBER",
          active: p.active,
          isHead: heads.has(id),
          memberCount: layout.memberCount.get(id) ?? 0,
          collapsed: collapsed.has(id),
          editing,
          selected: selectedId === id,
          highlighted: !!matches?.has(id),
          dimmed: !!matches && !matches.has(id),
          hasIssue: highlight.has(id),
          onToggle: toggle,
          onSelect,
        },
      });
    }
    return out;
  }, [layout, rankMap, viewById, editing, heads, collapsed, selectedId, matches, highlight, toggle, onSelect]);

  // ตำแหน่งระหว่างลากเก็บในเครื่อง แล้วจัดกลับตาม layout ทุกครั้ง (ผังคนไม่บันทึกพิกัด)
  const [nodes, setNodes] = useState<FlowNode[]>(computed);
  useEffect(() => setNodes(computed), [computed]);
  const onNodesChange = useCallback((changes: NodeChange<FlowNode>[]) => setNodes((ns) => applyNodeChanges(changes, ns)), []);

  const edges = useMemo<(Edge | BusFlowEdge)[]>(
    () =>
      layout.edges.map((e) =>
        e.kind === "bus"
          ? { id: `bus:${e.target}`, source: e.source, target: e.target, sourceHandle: "bottom", targetHandle: "left", type: "bus", data: { busX: e.busX }, deletable: editing, style: LINE }
          : { id: `step:${e.target}`, source: e.source, target: e.target, sourceHandle: "bottom", targetHandle: "top", type: "smoothstep", deletable: editing, style: LINE }
      ),
    [layout.edges, editing]
  );

  // ค้นหา: เลื่อนไปที่คนแรกที่ตรง
  useEffect(() => {
    if (!matches || !matches.size) return;
    const first = [...matches][0];
    const pos = layout.positions.get(first);
    if (pos) setCenter(pos.x + pos.width / 2, pos.y + pos.height / 2, { zoom: 1.1, duration: 400 });
  }, [matches, layout.positions, setCenter]);

  const problem = useCallback((sub: string, sup: string) => supervisorProblem(state.nodes, ranked, sub, sup), [state.nodes, ranked]);

  const isValidConnection = useCallback((c: Connection | Edge) => !!c.source && !!c.target && problem(c.target, c.source) === null, [problem]);
  const onConnect = useCallback((c: Connection) => c.source && c.target && onSetSupervisor(c.target, c.source), [onSetSupervisor]);
  const onConnectEnd = useCallback(
    (_e: MouseEvent | TouchEvent, cs: FinalConnectionState) => {
      if (cs.isValid || !cs.fromNode || !cs.toNode || cs.fromNode.id === cs.toNode.id) return;
      const fromSource = cs.fromHandle?.type !== "target";
      const sup = fromSource ? cs.fromNode.id : cs.toNode.id;
      const sub = fromSource ? cs.toNode.id : cs.fromNode.id;
      const why = problem(sub, sup);
      if (why) showToast.warning("Cannot connect", why);
    },
    [problem]
  );
  const onEdgesDelete = useCallback((deleted: Edge[]) => deleted.forEach((e) => onSetSupervisor(e.target, null)), [onSetSupervisor]);

  // ลากการ์ดไปวางบนหัวหน้าคนใหม่
  const onNodeDragStop = useCallback(
    (_e: unknown, node: FlowNode) => {
      const target = getIntersectingNodes(node).find((n) => n.type === "person" && n.id !== node.id);
      setNodes(computed);
      if (!target || node.type !== "person") return;
      const why = problem(node.id, target.id);
      if (why) showToast.warning("Cannot move here", why);
      else onSetSupervisor(node.id, target.id);
    },
    [getIntersectingNodes, computed, problem, onSetSupervisor]
  );

  return (
    <div className="h-[70vh] min-h-[480px] rounded-xl border border-slate-200 bg-slate-50" data-testid="org-people-canvas">
      <ReactFlow<FlowNode, Edge>
        key={scopeId}
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onConnect={onConnect}
        onConnectEnd={onConnectEnd}
        isValidConnection={isValidConnection}
        onEdgesDelete={onEdgesDelete}
        onNodeDragStop={onNodeDragStop}
        onPaneClick={() => onSelect(null)}
        nodesDraggable={editing}
        nodesConnectable={editing}
        edgesFocusable={editing}
        elementsSelectable
        deleteKeyCode={editing ? ["Delete", "Backspace"] : null}
        fitView
        fitViewOptions={{ padding: 0.15 }}
        minZoom={0.1}
        maxZoom={2}
        proOptions={{ hideAttribution: true }}
      >
        <Background gap={20} color="#cbd5e1" />
        <Controls showInteractive={false} position="bottom-left" />
        <MiniMap
          pannable
          zoomable
          position="bottom-right"
          nodeColor={(n) => (n.type === "person" ? ORG_RANK_STYLE[(n as PersonFlowNode).data.rank].bg : "#e2e8f0")}
          nodeStrokeColor="#94a3b8"
          ariaLabel="People chart overview"
        />
        <Panel position="top-right">
          <OrgExportButtons />
        </Panel>
        {!tree.members.length && (
          <Panel position="top-center" className="rounded-md bg-white px-3 py-2 text-sm text-slate-500 shadow-sm">
            No one in this department yet
          </Panel>
        )}
        {editing && (
          <Panel position="bottom-center" className="rounded-md bg-white/90 px-2 py-1 text-[11px] text-slate-500 shadow-sm" style={{ maxWidth: PEOPLE_BOX.width * 3 }}>
            Drag from a supervisor&apos;s bottom dot to a person, or drop a card onto their new supervisor · select a line and press Delete to remove a
            supervisor · click a card to change rank or department
          </Panel>
        )}
      </ReactFlow>
    </div>
  );
}

/** ผังบุคลากรในแผนก (โหลดเฉพาะตอนเลือกมุมมอง People) */
export function PeopleCanvas(props: PeopleCanvasProps) {
  return (
    <ReactFlowProvider>
      <PeopleCanvasInner {...props} />
    </ReactFlowProvider>
  );
}
