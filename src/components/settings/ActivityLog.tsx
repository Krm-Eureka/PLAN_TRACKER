"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, Loader2, Search } from "lucide-react";
import axios from "axios";
import { formatDateTime } from "@/utils/date";

type LogRow = {
  id: string;
  created_at: string;
  action: string | null;
  project_name: string | null;
  user_name: string | null;
  user_email: string | null;
  entity_type: string | null;
  entity_id: string | null;
  project_id: string | null;
  source: string | null;
  details: Record<string, unknown> | null;
};

type Filters = { from: string; to: string; actor: string; action: string; entity: string; source: string; q: string };

const ENTITIES = ["project", "task", "issue", "plan", "user", "role", "customer", "line", "auth", "system"];
const inputCls = "h-9 rounded-md border border-slate-200 bg-white px-2 text-sm";

function DetailValue({ v }: { v: unknown }) {
  if (v && typeof v === "object" && "from" in (v as object) && "to" in (v as object)) {
    const c = v as { from: unknown; to: unknown };
    return (
      <span>
        <span className="text-slate-400 line-through">{String(c.from ?? "—")}</span> → <span>{String(c.to ?? "—")}</span>
      </span>
    );
  }
  return <span>{typeof v === "object" ? JSON.stringify(v) : String(v)}</span>;
}

/** System activity log (admins): filter, page through and export who did what, when. */
export function ActivityLog() {
  const [filters, setFilters] = useState<Filters>({ from: "", to: "", actor: "", action: "", entity: "", source: "", q: "" });
  const [applied, setApplied] = useState<Filters>(filters);
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<LogRow[]>([]);
  const [meta, setMeta] = useState({ total: 0, totalPages: 1 });
  const [actions, setActions] = useState<{ action: string; count: number }[]>([]);
  const [actors, setActors] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<string | null>(null);

  const query = useCallback(
    (extra: Record<string, string> = {}) => {
      const p = new URLSearchParams();
      Object.entries({ ...applied, ...extra }).forEach(([k, v]) => v && p.set(k, v));
      return p.toString();
    },
    [applied]
  );

  useEffect(() => {
    let alive = true;
    setLoading(true);
    axios
      .get(`/api/admin/activity?${query({ page: String(page), limit: "50" })}`)
      .then((res) => {
        if (!alive) return;
        setRows(res.data.data);
        setMeta(res.data.meta);
        setActions(res.data.filters.actions);
        setActors(res.data.filters.actors);
        setError("");
      })
      .catch((e) => alive && setError(e?.response?.data?.message || "Could not load the activity log"))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [query, page]);

  const set = (k: keyof Filters) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setFilters((f) => ({ ...f, [k]: e.target.value }));
  const apply = (e?: React.FormEvent) => {
    e?.preventDefault();
    setPage(1);
    setApplied(filters);
  };
  const reset = () => {
    const empty = { from: "", to: "", actor: "", action: "", entity: "", source: "", q: "" };
    setFilters(empty);
    setApplied(empty);
    setPage(1);
  };

  return (
    <div className="space-y-3">
      <form onSubmit={apply} className="flex flex-wrap items-end gap-2">
        <label className="text-xs text-slate-500">
          From
          <input type="date" value={filters.from} onChange={set("from")} className={`${inputCls} block`} />
        </label>
        <label className="text-xs text-slate-500">
          To
          <input type="date" value={filters.to} onChange={set("to")} className={`${inputCls} block`} />
        </label>
        <select aria-label="Person" value={filters.actor} onChange={set("actor")} className={inputCls}>
          <option value="">Everyone</option>
          {actors.map((a) => (
            <option key={a.id} value={a.id}>{a.name}</option>
          ))}
        </select>
        <select aria-label="Action" value={filters.action} onChange={set("action")} className={inputCls}>
          <option value="">All actions</option>
          {actions.map((a) => (
            <option key={a.action} value={a.action}>{a.action} ({a.count})</option>
          ))}
        </select>
        <select aria-label="Type" value={filters.entity} onChange={set("entity")} className={inputCls}>
          <option value="">All types</option>
          {ENTITIES.map((t) => (
            <option key={t} value={t}>{t}</option>
          ))}
        </select>
        <select aria-label="Source" value={filters.source} onChange={set("source")} className={inputCls}>
          <option value="">Web + LINE</option>
          <option value="WEB">Web</option>
          <option value="LINE">LINE</option>
          <option value="SYSTEM">System</option>
        </select>
        <div className="relative min-w-[180px] flex-1">
          <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input value={filters.q} onChange={set("q")} placeholder="Search action, subject, person" className={`${inputCls} w-full pl-7`} />
        </div>
        <button type="submit" className="h-9 rounded-md bg-emerald-600 px-3 text-sm font-medium text-white hover:bg-emerald-700">Apply</button>
        <button type="button" onClick={reset} className="h-9 px-2 text-sm text-slate-500 hover:underline">Reset</button>
        <a
          href={`/api/admin/activity?${query({ format: "csv" })}`}
          className="ml-auto inline-flex h-9 items-center gap-1 rounded-md border border-slate-200 px-3 text-sm text-slate-700 hover:bg-slate-50"
        >
          <Download className="h-4 w-4" /> Export CSV
        </a>
      </form>

      {error && <p className="text-sm text-rose-600">{error}</p>}

      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs text-slate-500">
            <tr>
              <th className="px-3 py-2 font-medium">Time</th>
              <th className="px-3 py-2 font-medium">Person</th>
              <th className="px-3 py-2 font-medium">Action</th>
              <th className="px-3 py-2 font-medium">Subject</th>
              <th className="hidden px-3 py-2 font-medium md:table-cell">Type</th>
              <th className="hidden px-3 py-2 font-medium md:table-cell">Source</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={6} className="px-3 py-8 text-center text-slate-400">
                  <Loader2 className="mx-auto h-5 w-5 animate-spin" />
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-8 text-center text-slate-400">No activity matches these filters</td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr
                  key={r.id}
                  className={`align-top ${r.details ? "cursor-pointer hover:bg-slate-50" : ""}`}
                  onClick={() => r.details && setOpen(open === r.id ? null : r.id)}
                >
                  <td className="whitespace-nowrap px-3 py-2 text-xs text-slate-500">{formatDateTime(r.created_at)}</td>
                  <td className="px-3 py-2">
                    <div className="text-slate-800">{r.user_name || "System"}</div>
                    {r.user_email && <div className="text-[11px] text-slate-400">{r.user_email}</div>}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-xs text-slate-700">{r.action}</td>
                  <td className="px-3 py-2 text-slate-700">
                    {r.project_name || "-"}
                    {open === r.id && r.details && (
                      <dl className="mt-1.5 space-y-0.5 rounded bg-slate-50 p-2 text-xs text-slate-600">
                        {Object.entries(r.details).map(([k, v]) => (
                          <div key={k} className="flex gap-2">
                            <dt className="shrink-0 font-medium text-slate-500">{k}:</dt>
                            <dd className="break-all"><DetailValue v={v} /></dd>
                          </div>
                        ))}
                      </dl>
                    )}
                    {r.details && open !== r.id && <div className="text-[11px] text-emerald-700">Details ▸</div>}
                  </td>
                  <td className="hidden px-3 py-2 text-xs text-slate-500 md:table-cell">{r.entity_type || "-"}</td>
                  <td className="hidden px-3 py-2 text-xs text-slate-500 md:table-cell">{r.source || "-"}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between text-xs text-slate-500">
        <span>{meta.total} entries · kept for 1 year</span>
        <span className="flex items-center gap-2">
          <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded border border-slate-200 px-2 py-1 disabled:opacity-40">
            Previous
          </button>
          Page {page} of {meta.totalPages}
          <button type="button" disabled={page >= meta.totalPages} onClick={() => setPage((p) => p + 1)} className="rounded border border-slate-200 px-2 py-1 disabled:opacity-40">
            Next
          </button>
        </span>
      </div>
    </div>
  );
}
