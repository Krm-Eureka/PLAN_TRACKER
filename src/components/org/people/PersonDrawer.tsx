"use client";

import { useEffect, useMemo, useState } from "react";
import { Crown, Mail, X } from "lucide-react";
import { api } from "@/lib/axios";
import { useEscapeToClose } from "@/hooks/useEscapeToClose";
import { ORG_NODE_LABEL, ORG_RANKS, ORG_RANK_LABEL, ORG_RANK_STYLE, isOrgRank, type OrgRank } from "@/constants/org";
import type { OrgState } from "@/utils/orgChanges";
import { departmentScopeOf, supervisorProblem } from "@/utils/orgPeople";
import { personDisplayName, type OrgViewPerson } from "../types";
import { PersonAvatar } from "./PersonAvatar";

const fieldCls =
  "h-9 w-full rounded-md border border-slate-200 bg-white px-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500";

/** ข้อมูลเพิ่มจาก GET /api/org/people/[id] (ตรงกับ OrgPersonCard ใน orgService) */
type PersonCard = {
  id: string;
  name: string;
  position: string | null;
  email: string | null;
  department_id: string | null;
  department_name: string | null;
  org_rank: OrgRank;
  supervisor: { id: string; name: string } | null;
  direct_reports: number;
  active_tasks: number;
};

/**
 * แผงรายละเอียดคนด้านขวา — โหมดดู: ข้อมูลพื้นฐาน (ไม่มีเบอร์โทร/สิทธิ์)
 * โหมดแก้: เปลี่ยนระดับ / หัวหน้า / แผนก เป็น op ใน draft (ค่าที่แสดงมาจาก draft เสมอ)
 */
export function PersonDrawer({
  personId,
  state,
  people,
  editing,
  onClose,
  onSetRank,
  onSetSupervisor,
  onMovePerson,
}: {
  personId: string;
  state: OrgState;
  people: OrgViewPerson[];
  editing: boolean;
  onClose: () => void;
  onSetRank: (userId: string, rank: OrgRank) => void;
  onSetSupervisor: (userId: string, supervisorId: string | null) => void;
  onMovePerson: (userId: string, departmentId: string) => void;
}) {
  useEscapeToClose(true, onClose);
  const [card, setCard] = useState<PersonCard | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let alive = true;
    setCard(null);
    setError("");
    api
      .get(`/api/org/people/${encodeURIComponent(personId)}`)
      .then((res) => alive && setCard((res.data as { person: PersonCard }).person))
      .catch(() => alive && setError("Could not load this person's details"));
    return () => {
      alive = false;
    };
  }, [personId, retry]);

  const ranked = state.people;
  const me = ranked.find((p) => p.id === personId);
  const view = people.find((p) => p.id === personId);
  const nodeName = useMemo(() => new Map(state.nodes.map((n) => [n.department_id, n.name])), [state.nodes]);
  const isHead = state.nodes.some((n) => n.head_user_id === personId);

  const supervisorOptions = useMemo(() => {
    if (!me) return [];
    return ranked
      .filter((p) => p.id !== personId && supervisorProblem(state.nodes, ranked, personId, p.id) === null)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [me, ranked, personId, state.nodes]);
  const departments = useMemo(
    () => state.nodes.filter((n) => n.is_active && (n.node_type === "DEPARTMENT" || n.node_type === "TEAM")).sort((a, b) => a.name.localeCompare(b.name)),
    [state.nodes]
  );

  if (!me) return null;
  const rank: OrgRank = isOrgRank(me.org_rank) ? me.org_rank : "MEMBER";
  const style = ORG_RANK_STYLE[rank];
  const supervisor = me.supervisor_id ? ranked.find((p) => p.id === me.supervisor_id) : undefined;
  const reports = ranked.filter((p) => p.supervisor_id === personId).length;
  const scope = departmentScopeOf(state.nodes, me.department_id);

  return (
    <aside
      className="fixed inset-y-0 right-0 z-40 flex w-full max-w-sm flex-col border-l border-slate-200 bg-white shadow-xl"
      role="dialog"
      aria-label="Person details"
      data-testid="org-person-drawer"
    >
      <div className="flex items-start gap-3 border-b border-slate-100 p-4">
        <PersonAvatar name={me.name} color={view?.color ?? null} size={48} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-slate-900">{view ? personDisplayName(view) : me.name}</p>
          {view?.name_th && view.name_th !== view.name_en && <p className="truncate text-xs text-slate-500">{view.name_th}</p>}
          <span className="mt-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold" style={{ background: style.bg, color: style.text, border: "1px solid #cbd5e1" }}>
            {isHead && <Crown className="h-3 w-3" />} {style.badge}
          </span>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 text-slate-400 hover:bg-slate-100">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4 text-sm">
        <dl className="grid grid-cols-[110px_1fr] gap-x-2 gap-y-2">
          <dt className="text-slate-500">Position</dt>
          <dd className="text-slate-800">{card?.position ?? view?.position ?? "—"}</dd>
          <dt className="text-slate-500">Department</dt>
          <dd className="text-slate-800">{(me.department_id && nodeName.get(me.department_id)) || "—"}</dd>
          <dt className="text-slate-500">Supervisor</dt>
          <dd className="text-slate-800">{supervisor?.name ?? "—"}</dd>
          <dt className="text-slate-500">Direct reports</dt>
          <dd className="text-slate-800">{reports}</dd>
          <dt className="text-slate-500">Active tasks</dt>
          <dd className="text-slate-800">{card ? card.active_tasks : error ? "—" : "…"}</dd>
          <dt className="text-slate-500">Email</dt>
          <dd className="min-w-0 truncate text-slate-800">
            {card?.email ? (
              <a href={`mailto:${card.email}`} className="inline-flex items-center gap-1 text-emerald-700 hover:underline">
                <Mail className="h-3.5 w-3.5" /> {card.email}
              </a>
            ) : card ? (
              "—"
            ) : error ? (
              "—"
            ) : (
              "…"
            )}
          </dd>
        </dl>
        {error && (
          <p className="text-xs text-rose-600">
            {error}{" "}
            <button type="button" className="underline" onClick={() => setRetry((n) => n + 1)}>
              Retry
            </button>
          </p>
        )}

        {editing && (
          <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3" data-testid="org-person-edit">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-600">Rank</span>
              <select className={fieldCls} value={rank} onChange={(e) => isOrgRank(e.target.value) && onSetRank(personId, e.target.value)} aria-label="Rank">
                {ORG_RANKS.map((r) => (
                  <option key={r} value={r}>
                    {ORG_RANK_LABEL[r]}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-600">Supervisor</span>
              <select
                className={fieldCls}
                value={me.supervisor_id ?? ""}
                onChange={(e) => onSetSupervisor(personId, e.target.value || null)}
                aria-label="Supervisor"
              >
                <option value="">No supervisor</option>
                {supervisor && !supervisorOptions.some((p) => p.id === supervisor.id) && <option value={supervisor.id}>{supervisor.name} (invalid)</option>}
                {supervisorOptions.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} · {ORG_RANK_LABEL[p.org_rank]}
                  </option>
                ))}
              </select>
              <span className="mt-1 block text-[11px] text-slate-500">Only people in the same department with a higher rank are listed.</span>
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-600">Department</span>
              <select
                className={fieldCls}
                value={me.department_id ?? ""}
                onChange={(e) => e.target.value && onMovePerson(personId, e.target.value)}
                aria-label="Department"
              >
                {!me.department_id && <option value="">—</option>}
                {departments.map((n) => (
                  <option key={n.department_id} value={n.department_id}>
                    {n.name} ({ORG_NODE_LABEL[n.node_type]})
                  </option>
                ))}
              </select>
              {scope && <span className="mt-1 block text-[11px] text-slate-500">Moving to another department removes this person&apos;s supervisor and direct reports links.</span>}
            </label>
          </div>
        )}
      </div>
    </aside>
  );
}
