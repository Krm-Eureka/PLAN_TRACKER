"use client";

import { memo } from "react";
import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { ChevronDown, ChevronRight, Crown } from "lucide-react";
import { ORG_RANK_STYLE, type OrgRank } from "@/constants/org";
import { PEOPLE_BOX } from "@/utils/orgPeopleLayout";
import { PersonAvatar } from "./PersonAvatar";

export type PersonNodeData = {
  id: string;
  name: string;
  position: string | null;
  color: string | null;
  rank: OrgRank;
  active: boolean;
  isHead: boolean;
  /** จำนวน Member ใต้คนนี้ (ปุ่มยุบ/ขยาย) */
  memberCount: number;
  collapsed: boolean;
  editing: boolean;
  selected: boolean;
  highlighted: boolean;
  dimmed: boolean;
  hasIssue: boolean;
  onToggle: (id: string) => void;
  onSelect: (id: string) => void;
};
export type PersonFlowNode = Node<PersonNodeData, "person">;
export type HeaderFlowNode = Node<{ label: string }, "header">;

const handle = "!h-2.5 !w-2.5 !border-white !bg-slate-400";

/**
 * การ์ดแคปซูลของหนึ่งคน: Avatar วงกลมซ้าย + ป้ายระดับ + ชื่อ + ตำแหน่งงาน
 * สีตามระดับ (Manager navy / Asst indigo / TL teal / Member ขาว) — ไม่มีกรอบรูปเพชร
 */
export const PersonCapsule = memo(function PersonCapsule({ data }: NodeProps<PersonFlowNode>) {
  const d = data;
  const style = ORG_RANK_STYLE[d.rank];
  const member = d.rank === "MEMBER";
  const w = member ? PEOPLE_BOX.memberWidth : PEOPLE_BOX.width;
  const h = member ? PEOPLE_BOX.memberHeight : PEOPLE_BOX.height;
  const ring = d.hasIssue
    ? "ring-2 ring-rose-400"
    : d.selected
      ? "ring-2 ring-emerald-500"
      : d.highlighted
        ? "ring-2 ring-amber-400"
        : "";

  return (
    <div
      data-testid={`org-personcard-${d.id}`}
      onClick={() => d.onSelect(d.id)}
      className={`relative flex cursor-pointer items-center gap-2.5 rounded-full border pl-1.5 pr-4 shadow-sm transition-opacity ${member ? "border-slate-200" : "border-transparent"} ${ring} ${
        d.dimmed ? "opacity-30" : d.active ? "" : "opacity-60"
      }`}
      style={{ width: w, height: h, background: style.bg, color: style.text }}
      title={[d.name, d.position].filter(Boolean).join(" · ")}
    >
      <Handle id="top" type="target" position={Position.Top} isConnectable={d.editing} className={`${handle} ${d.editing ? "" : "!opacity-0"}`} />
      <Handle id="left" type="target" position={Position.Left} isConnectable={false} className="!opacity-0" />
      <PersonAvatar name={d.name} color={d.color} size={member ? 38 : 50} ring={!member} />
      <div className="min-w-0 flex-1 leading-tight">
        {!member && (
          <div className="flex items-center gap-1 text-[9px] font-bold tracking-wider opacity-80">
            {style.badge}
            {d.isHead && <Crown className="h-3 w-3" aria-label="Unit head" />}
          </div>
        )}
        <div className={`truncate font-semibold ${member ? "text-[13px]" : "text-sm"}`}>{d.name}</div>
        <div className={`truncate text-[11px] ${member ? "text-slate-500" : "opacity-80"}`}>
          {d.position || (member ? " " : "")}
          {!d.active && " (pending)"}
        </div>
      </div>
      {d.memberCount > 0 && (
        <button
          type="button"
          className="nodrag absolute -bottom-3 left-1/2 inline-flex -translate-x-1/2 items-center gap-0.5 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-medium text-slate-600 shadow-sm hover:bg-slate-50"
          onClick={(e) => {
            e.stopPropagation();
            d.onToggle(d.id);
          }}
          aria-expanded={!d.collapsed}
          aria-label={`${d.collapsed ? "Show" : "Hide"} ${d.memberCount} members under ${d.name}`}
        >
          {d.collapsed ? <ChevronRight className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          {d.memberCount}
        </button>
      )}
      <Handle id="bottom" type="source" position={Position.Bottom} isConnectable={d.editing && !member} className={`${handle} ${d.editing && !member ? "" : "!opacity-0"}`} />
    </div>
  );
});

/** หัวคอลัมน์ "No supervisor" */
export const ColumnHeader = memo(function ColumnHeader({ data }: NodeProps<HeaderFlowNode>) {
  return (
    <div
      className="flex items-center justify-center rounded-full border border-dashed border-slate-300 bg-slate-100 text-xs font-semibold text-slate-500"
      style={{ width: PEOPLE_BOX.memberWidth, height: PEOPLE_BOX.memberHeight }}
    >
      {data.label}
    </div>
  );
});
