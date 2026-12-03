"use client";

import { useMemo, useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useEscapeToClose } from "@/hooks/useEscapeToClose";
import { ORG_NAME_MAX, ORG_NODE_LABEL, ORG_NODE_TYPES, type OrgNodeType } from "@/constants/org";
import { childrenMap, descendantsOf } from "@/utils/graph";
import type { OrgOp, OrgState } from "@/utils/orgChanges";
import { personDisplayName, type OrgViewPerson } from "./types";
import { RequiredMark, RequiredHint } from "@/components/ui/RequiredMark";
import { isBlank } from "@/utils/required";

const fieldCls =
  "h-9 w-full rounded-md border border-slate-200 bg-white px-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500";

export type EditorTarget = { mode: "edit"; id: string } | { mode: "create"; parent: string | null };

/**
 * แก้ไข / เพิ่มหน่วยในผัง — คืนเป็น op ให้ draft (ยังไม่บันทึกจนกว่าจะกด Review & save)
 * ตัวเลือก "อยู่ภายใต้" ไม่แสดงตัวเองและลูกหลาน (กันวงวนตั้งแต่หน้าจอ)
 */
export function OrgNodeEditor({
  target,
  state,
  people,
  newTempId,
  onApply,
  onClose,
}: {
  target: EditorTarget;
  state: OrgState;
  people: OrgViewPerson[];
  newTempId: () => string;
  onApply: (ops: OrgOp[]) => void;
  onClose: () => void;
}) {
  useEscapeToClose(true, onClose);
  const current = target.mode === "edit" ? state.nodes.find((n) => n.department_id === target.id) : undefined;

  const [name, setName] = useState(current?.name ?? "");
  const [nodeType, setNodeType] = useState<OrgNodeType>(current?.node_type ?? "DEPARTMENT");
  const [parent, setParent] = useState<string>(current ? current.parent_department_id ?? "" : target.mode === "create" ? target.parent ?? "" : "");
  const [color, setColor] = useState(current?.color ?? "#10b981");
  const [head, setHead] = useState(current?.head_user_id ?? "");
  const [active, setActive] = useState(current?.is_active ?? true);

  const parentOptions = useMemo(() => {
    if (!current) return state.nodes;
    const blocked = new Set([current.department_id, ...descendantsOf(childrenMap(new Map(state.nodes.map((n) => [n.department_id, n.parent_department_id]))), current.department_id)]);
    return state.nodes.filter((n) => !blocked.has(n.department_id));
  }, [current, state.nodes]);

  const activePeople = useMemo(() => people.filter((p) => p.active).sort((a, b) => personDisplayName(a).localeCompare(personDisplayName(b))), [people]);

  const save = () => {
    const ops: OrgOp[] = [];
    const parentId = parent || null;
    if (!current) {
      ops.push({ op: "create_node", temp_id: newTempId(), name, node_type: nodeType, parent: parentId, color, head_user_id: head || null });
    } else {
      const id = current.department_id;
      if ((current.parent_department_id ?? null) !== parentId) ops.push({ op: "move_node", department_id: id, parent: parentId });
      const patch: Extract<OrgOp, { op: "update_node" }> = { op: "update_node", department_id: id };
      if (name.trim() !== current.name) patch.name = name;
      if (nodeType !== current.node_type) patch.node_type = nodeType;
      if ((color || null) !== current.color) patch.color = color || null;
      if ((head || null) !== current.head_user_id) patch.head_user_id = head || null;
      if (Object.keys(patch).length > 2) ops.push(patch);
      if (active !== current.is_active) ops.push({ op: "set_active", department_id: id, is_active: active });
    }
    if (ops.length) onApply(ops);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" aria-labelledby="org-editor-title">
      <div className="w-full max-w-md space-y-4 rounded-xl bg-white p-5 shadow-xl">
        <div className="flex items-center justify-between">
          <h2 id="org-editor-title" className="text-base font-semibold text-slate-900">
            {current ? `Edit ${current.name}` : "Add a unit"}
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-full p-1 text-slate-400 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        <label className="block space-y-1 text-xs text-slate-500">
          <span>Name <RequiredMark /></span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={ORG_NAME_MAX} className={fieldCls} autoFocus />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block space-y-1 text-xs text-slate-500">
            Type
            <select value={nodeType} onChange={(e) => setNodeType(e.target.value as OrgNodeType)} className={fieldCls}>
              {ORG_NODE_TYPES.map((t) => (
                <option key={t} value={t}>{ORG_NODE_LABEL[t]}</option>
              ))}
            </select>
          </label>
          <label className="block space-y-1 text-xs text-slate-500">
            Color
            <input type="color" value={color || "#10b981"} onChange={(e) => setColor(e.target.value)} className="h-9 w-full rounded-md border border-slate-200 bg-white px-1" />
          </label>
        </div>
        <label className="block space-y-1 text-xs text-slate-500">
          Inside
          <select value={parent} onChange={(e) => setParent(e.target.value)} className={fieldCls}>
            <option value="">— Top level —</option>
            {parentOptions.map((n) => (
              <option key={n.department_id} value={n.department_id}>
                {n.name} ({ORG_NODE_LABEL[n.node_type]})
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-1 text-xs text-slate-500">
          Head (shown on the chart only, does not change permissions)
          <select value={head} onChange={(e) => setHead(e.target.value)} className={fieldCls}>
            <option value="">— No head —</option>
            {activePeople.map((p) => (
              <option key={p.id} value={p.id}>
                {personDisplayName(p)}
                {p.position ? ` · ${p.position}` : ""}
              </option>
            ))}
          </select>
        </label>
        {current && (
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
            Active (turn off instead of deleting)
          </label>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <RequiredHint show={isBlank(name)} className="mr-auto self-center" />
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="button" onClick={save} disabled={!name.trim()} className="bg-emerald-600 text-white hover:bg-emerald-700">
            {current ? "Apply" : "Add"}
          </Button>
        </div>
      </div>
    </div>
  );
}
