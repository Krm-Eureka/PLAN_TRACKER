"use client";

import { ChevronRight, Crown } from "lucide-react";
import { ORG_RANK_STYLE } from "@/constants/org";
import type { OrgState } from "@/utils/orgChanges";
import type { PeopleTree, RankedPerson } from "@/utils/orgPeople";
import { personDisplayName, type OrgViewPerson } from "../types";
import { PersonAvatar } from "./PersonAvatar";

/** มุมมองรายการแบบต้นไม้ของคนในแผนก (ค่าเริ่มต้นบนมือถือ) */
export function PeopleList({
  tree,
  ranked,
  people,
  state,
  query,
  highlight,
  onSelect,
}: {
  tree: PeopleTree;
  ranked: Map<string, RankedPerson>;
  people: OrgViewPerson[];
  state: OrgState;
  query: string;
  highlight: ReadonlySet<string>;
  onSelect: (id: string) => void;
}) {
  const viewById = new Map(people.map((p) => [p.id, p]));
  const heads = new Set(state.nodes.map((n) => n.head_user_id));
  const q = query.trim().toLowerCase();
  const matches = (id: string) => {
    if (!q) return true;
    const v = viewById.get(id);
    return `${ranked.get(id)?.name ?? ""} ${v?.name_th ?? ""} ${v?.nickname ?? ""} ${v?.position ?? ""}`.toLowerCase().includes(q);
  };
  const subtreeMatches = (id: string, seen = new Set<string>()): boolean => {
    if (seen.has(id)) return false;
    seen.add(id);
    return matches(id) || (tree.children.get(id) ?? []).some((c) => subtreeMatches(c, seen));
  };

  const row = (id: string, depth: number, seen: Set<string>): React.ReactNode => {
    if (seen.has(id) || !subtreeMatches(id)) return null;
    seen.add(id);
    const p = ranked.get(id);
    if (!p) return null;
    const v = viewById.get(id);
    const style = ORG_RANK_STYLE[p.org_rank];
    const kids = tree.children.get(id) ?? [];
    return (
      <li key={id}>
        <button
          type="button"
          onClick={() => onSelect(id)}
          data-testid={`org-personrow-${id}`}
          className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-slate-50 ${highlight.has(id) ? "ring-1 ring-rose-400" : ""}`}
          style={{ paddingLeft: 8 + depth * 18 }}
        >
          {depth > 0 && <ChevronRight className="h-3 w-3 shrink-0 text-slate-300" />}
          <PersonAvatar name={p.name} color={v?.color ?? null} size={28} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium text-slate-800">{v ? personDisplayName(v) : p.name}</span>
            {v?.position && <span className="block truncate text-xs text-slate-500">{v.position}</span>}
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[9px] font-bold" style={{ background: style.bg, color: style.text, border: "1px solid #cbd5e1" }}>
            {heads.has(id) && <Crown className="h-2.5 w-2.5" />}
            {style.badge}
          </span>
        </button>
        {kids.length > 0 && <ul>{kids.map((c) => row(c, depth + 1, seen))}</ul>}
      </li>
    );
  };

  const seen = new Set<string>();
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-2" data-testid="org-people-list">
      {tree.members.length ? <ul>{tree.roots.map((r) => row(r, 0, seen))}</ul> : <p className="p-4 text-center text-sm text-slate-500">No one in this department yet</p>}
    </div>
  );
}
