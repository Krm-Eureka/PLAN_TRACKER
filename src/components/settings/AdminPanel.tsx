"use client";
import { isPendingRole } from "@/lib/roles";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Building2, Database, Gauge, History, Plus, Search, ShieldCheck, Trash2, Users } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { ActivityLog } from "@/components/settings/ActivityLog";
import { LimitsManager } from "@/components/settings/LimitsManager";
import { ACTIVITY_FILTER_KEYS } from "@/components/settings/activity/types";
import { SAVED_VIEW_PARAM } from "@/constants/savedViews";
import { api as axios } from "@/lib/axios";
import { showToast } from "@/utils/toast";
import { ResyncProjectStatusButton } from "@/components/settings/ResyncProjectStatusButton";
import { RequiredMark } from "@/components/ui/RequiredMark";
import { hasBlank, isBlank } from "@/utils/required";

type Scope = "GLOBAL" | "DEPT" | "OWNED" | "NONE";
const SCOPES: Scope[] = ["GLOBAL", "DEPT", "OWNED", "NONE"];
const SCOPE_LABEL: Record<Scope, string> = {
  GLOBAL: "Whole organization",
  DEPT: "Own department",
  OWNED: "Own items only",
  NONE: "No access",
};
const SCOPE_COLS = [
  { key: "view_scope", label: "View projects/tasks" },
  { key: "project_edit_scope", label: "Edit projects" },
  { key: "task_edit_scope", label: "Edit tasks" },
  { key: "user_manage_scope", label: "Manage users" },
] as const;

type RoleRow = {
  id: string;
  role_name: string;
  view_scope: string | null;
  project_edit_scope: string | null;
  task_edit_scope: string | null;
  user_manage_scope: string | null;
  can_manage_templates?: boolean;
  user_count: number;
};
export type AdminUser = {
  id: string;
  name_th: string;
  name_en: string;
  email: string;
  position: string | null;
  role_system: string | null;
  department_id: string | null;
  /** linked LINE account, if any */
  line?: { display_name: string | null; suspended: boolean } | null;
};
export type AdminDept = { department_id: string; label: string };

type Customer = {
  id: string;
  display_name: string;
  name_en: string | null;
  name_th: string | null;
  short_name_en: string | null;
  short_name_th: string | null;
  project_count: number;
};

const selectCls =
  "h-8 rounded-md border border-slate-200 bg-white px-2 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500";
const inputCls =
  "h-8 w-full rounded-md border border-slate-200 bg-white px-2 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500";

const TABS = [
  { key: "roles", label: "Roles & permissions", icon: ShieldCheck },
  { key: "users", label: "Users", icon: Users },
  { key: "customers", label: "Customers", icon: Building2 },
  { key: "data", label: "Data health", icon: Database },
  { key: "activity", label: "Activity log", icon: History },
  { key: "limits", label: "Limits", icon: Gauge },
] as const;

export function AdminPanel({
  users: initialUsers,
  departments,
  myUserId,
  canViewAudit,
  canManageLimits,
}: {
  users: AdminUser[];
  departments: AdminDept[];
  myUserId: string;
  /** ดู Audit Trail ได้ (แอดมิน / view_scope GLOBAL) — ไม่ได้ก็ซ่อนแท็บ Activity log */
  canViewAudit: boolean;
  /** แก้โควต้า/เพดาน (Admin, Super Admin เท่านั้น) — ไม่ได้ก็ซ่อนแท็บ Limits */
  canManageLimits: boolean;
}) {
  const sp = useSearchParams();
  const tabs = TABS.filter((t) => (t.key !== "activity" || canViewAudit) && (t.key !== "limits" || canManageLimits));
  // ลิงก์ที่มีตัวกรองของ Activity log → เปิดแท็บนั้นเลย
  const [tab, setTab] = useState<(typeof TABS)[number]["key"]>(() =>
    canViewAudit && ([...ACTIVITY_FILTER_KEYS, SAVED_VIEW_PARAM] as string[]).some((k) => sp.get(k)) ? "activity" : "roles"
  );
  const [roles, setRoles] = useState<RoleRow[]>([]);

  const loadRoles = useCallback(async () => {
    try {
      const res = await axios.get("/api/roles");
      setRoles(res.data.data || []);
    } catch {
      showToast.error("Could not load roles");
    }
  }, []);
  useEffect(() => {
    loadRoles();
  }, [loadRoles]);

  return (
    <div className="rounded-xl border border-slate-200 bg-white">
      <div className="flex flex-wrap gap-1 border-b border-slate-100 p-2">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
              tab === t.key ? "bg-emerald-50 text-emerald-700" : "text-slate-600 hover:bg-slate-50"
            }`}
          >
            <t.icon className="h-4 w-4" />
            {t.label}
          </button>
        ))}
      </div>
      <div className="p-4">
        {tab === "roles" && <RoleManager roles={roles} reload={loadRoles} />}
        {tab === "users" && (
          <UserAccessManager users={initialUsers} roles={roles} departments={departments} myUserId={myUserId} />
        )}
        {tab === "customers" && <CustomerManager />}
        {tab === "data" && <DataHealth />}
        {tab === "activity" && canViewAudit && <ActivityLog />}
        {tab === "limits" && canManageLimits && <LimitsManager />}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
function RoleManager({ roles, reload }: { roles: RoleRow[]; reload: () => void }) {
  const [newName, setNewName] = useState("");

  const update = async (role: RoleRow, key: string, value: string | boolean) => {
    try {
      await axios.patch(`/api/roles/${role.id}`, { [key]: value });
      showToast.success(`Saved permissions for ${role.role_name} (takes effect within 5 minutes)`);
      reload();
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } } };
      showToast.error(e.response?.data?.message || "Could not save");
      reload();
    }
  };
  const create = async () => {
    if (!newName.trim()) return;
    try {
      await axios.post("/api/roles", { role_name: newName.trim() });
      setNewName("");
      reload();
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } } };
      showToast.error(e.response?.data?.message || "Could not create the role");
    }
  };
  const remove = async (role: RoleRow) => {
    if (!confirm(`Delete role "${role.role_name}"?`)) return;
    try {
      await axios.delete(`/api/roles/${role.id}`);
      reload();
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } } };
      showToast.error(e.response?.data?.message || "Could not delete");
    }
  };

  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-500">
        Whole organization = every department · Own department = own department + related projects · Own items only = projects where the user is responsible or has a task
        <br />Manage templates = create and edit project templates (admins always can; everyone can use templates)
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
              <th className="py-2 pr-3 font-medium">Role</th>
              <th className="py-2 pr-3 text-right font-medium">Users</th>
              {SCOPE_COLS.map((c) => (
                <th key={c.key} className="py-2 pr-3 font-medium">{c.label}</th>
              ))}
              <th className="py-2 pr-3 font-medium" title="Create and edit project templates (admins always can)">Manage templates</th>
              <th />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {roles.map((r) => (
              <tr key={r.id}>
                <td className="py-2 pr-3 font-medium text-slate-800">{r.role_name}</td>
                <td className="py-2 pr-3 text-right tabular-nums text-slate-600">{r.user_count}</td>
                {SCOPE_COLS.map((c) => (
                  <td key={c.key} className="py-2 pr-3">
                    <select
                      aria-label={`${c.label} for ${r.role_name}`}
                      className={selectCls}
                      value={String(r[c.key] || "NONE").toUpperCase()}
                      onChange={(e) => update(r, c.key, e.target.value)}
                    >
                      {SCOPES.map((s) => (
                        <option key={s} value={s}>{SCOPE_LABEL[s]}</option>
                      ))}
                    </select>
                  </td>
                ))}
                <td className="py-2 pr-3">
                  <input
                    type="checkbox"
                    aria-label={`Manage templates for ${r.role_name}`}
                    checked={r.can_manage_templates === true}
                    onChange={(e) => update(r, "can_manage_templates", e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 accent-emerald-600"
                  />
                </td>
                <td className="py-2 text-right">
                  {r.user_count === 0 && (
                    <button type="button" aria-label={`Delete ${r.role_name}`} onClick={() => remove(r)} className="text-slate-400 hover:text-red-600">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <label className="block max-w-sm space-y-1 text-xs text-slate-600">
        <span>
          New role name <RequiredMark />
        </span>
        <span className="flex gap-2">
        <input className={inputCls} placeholder="e.g. QA Lead" value={newName} onChange={(e) => setNewName(e.target.value)} />
        <button type="button" onClick={create} disabled={isBlank(newName)} className="inline-flex shrink-0 items-center gap-1 rounded-md bg-emerald-600 px-3 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50">
          <Plus className="h-3.5 w-3.5" /> Add role
        </button>
        </span>
      </label>
    </div>
  );
}

// ---------------------------------------------------------------------------
function UserAccessManager({
  users: initial,
  roles,
  departments,
  myUserId,
}: {
  users: AdminUser[];
  roles: RoleRow[];
  departments: AdminDept[];
  myUserId: string;
}) {
  const [users, setUsers] = useState(initial);
  const [q, setQ] = useState("");
  const [deptFilter, setDeptFilter] = useState("");
  const [pendingOnly, setPendingOnly] = useState(false);
  const pendingCount = users.filter((u) => isPendingRole(u.role_system)).length;

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return users.filter(
      (u) =>
        (!pendingOnly || isPendingRole(u.role_system)) &&
        (!deptFilter || (u.department_id || "") === deptFilter) &&
        (!s || [u.name_th, u.name_en, u.email, u.position, u.role_system].some((x) => String(x || "").toLowerCase().includes(s)))
    );
  }, [users, q, deptFilter, pendingOnly]);

  const lineAction = async (u: AdminUser, action: "suspend" | "unsuspend" | "unlink") => {
    const who = u.name_en || u.name_th || u.email;
    const ask = {
      suspend: `Suspend LINE access for ${who}? They will only be able to contact the admin.`,
      unsuspend: `Restore LINE access for ${who}?`,
      unlink: `Disconnect LINE from ${who}? They can connect again themselves.`,
    }[action];
    if (!confirm(ask)) return;
    try {
      const res = await axios.patch(`/api/users/${u.id}/line`, { action });
      setUsers((prev) => prev.map((x) => (x.id === u.id ? { ...x, line: res.data.data } : x)));
      const done = action === "unlink" ? "disconnected" : action === "suspend" ? "suspended" : "restored";
      showToast.success(`LINE ${done} for ${who}`);
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } } };
      showToast.error(e.response?.data?.message || "Could not update LINE access");
    }
  };

  const save = async (u: AdminUser, patch: Partial<Pick<AdminUser, "role_system" | "department_id">>) => {
    try {
      const res = await axios.patch(`/api/users/${u.id}/access`, patch);
      setUsers((prev) => prev.map((x) => (x.id === u.id ? { ...x, ...res.data.data } : x)));
      showToast.success(`Saved ${u.name_en || u.name_th || u.email} (takes effect within 5 minutes)`);
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } } };
      showToast.error(e.response?.data?.message || "Could not save");
    }
  };

  return (
    <div className="space-y-3">
      {pendingCount > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          {pendingCount} access request(s) waiting — choose a role (and check the department) to approve.
          <button type="button" onClick={() => setPendingOnly((v) => !v)} className="ml-auto text-xs font-medium underline">
            {pendingOnly ? "Show all users" : "Show requests only"}
          </button>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input className={`${inputCls} pl-7`} placeholder="Search name, email, position" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className={selectCls} value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)}>
          <option value="">All departments</option>
          {departments.map((d) => (
            <option key={d.department_id} value={d.department_id}>{d.label}</option>
          ))}
        </select>
      </div>
      <div className="max-h-[480px] overflow-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="sticky top-0 bg-white">
            <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
              <th className="py-2 pr-3 font-medium">Name</th>
              <th className="py-2 pr-3 font-medium">Position</th>
              <th className="py-2 pr-3 font-medium">Department</th>
              <th className="py-2 pr-3 font-medium">Role</th>
              <th className="py-2 pr-3 font-medium">LINE</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {shown.map((u) => (
              <tr key={u.id}>
                <td className="py-2 pr-3">
                  <div className="font-medium text-slate-800">{u.name_th || u.name_en}</div>
                  <div className="text-[11px] text-slate-400">{u.email}</div>
                </td>
                <td className="py-2 pr-3 text-xs text-slate-600">{u.position || "-"}</td>
                <td className="py-2 pr-3">
                  <select
                    aria-label={`Department of ${u.name_en || u.name_th}`}
                    className={selectCls}
                    value={u.department_id || ""}
                    onChange={(e) => save(u, { department_id: e.target.value })}
                  >
                    <option value="">— None —</option>
                    {departments.map((d) => (
                      <option key={d.department_id} value={d.department_id}>{d.label}</option>
                    ))}
                  </select>
                </td>
                <td className="py-2 pr-3">
                  <select
                    aria-label={`Role of ${u.name_en || u.name_th}`}
                    className={selectCls}
                    value={roles.find((r) => r.role_name.toLowerCase() === (u.role_system || "").toLowerCase())?.role_name || ""}
                    disabled={u.id === myUserId}
                    title={u.id === myUserId ? "You cannot change your own role" : undefined}
                    onChange={(e) => save(u, { role_system: e.target.value })}
                  >
                    <option value="" disabled>{u.role_system || "— Choose —"}</option>
                    {roles.map((r) => (
                      <option key={r.id} value={r.role_name}>{r.role_name}</option>
                    ))}
                  </select>
                </td>
                <td className="py-2 pr-3 text-xs">
                  {!u.line ? (
                    <span className="text-slate-400">Not linked</span>
                  ) : (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={u.line.suspended ? "font-medium text-rose-600" : "text-emerald-700"}>
                        {u.line.suspended ? "Suspended" : u.line.display_name || "Linked"}
                      </span>
                      <button
                        type="button"
                        onClick={() => lineAction(u, u.line?.suspended ? "unsuspend" : "suspend")}
                        className="rounded border border-slate-200 px-1.5 py-0.5 text-[11px] hover:bg-slate-50"
                      >
                        {u.line.suspended ? "Unsuspend" : "Suspend"}
                      </button>
                      <button
                        type="button"
                        onClick={() => lineAction(u, "unlink")}
                        className="rounded border border-slate-200 px-1.5 py-0.5 text-[11px] text-slate-500 hover:bg-slate-50"
                      >
                        Unlink
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-400">Showing {shown.length} of {users.length} users</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
type BackfillGroup = { key: string; name: string; variants: string[]; project_count: number; existing_customer: string | null };

function CustomerManager() {
  const [list, setList] = useState<Customer[]>([]);
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<Customer | null>(null);
  const [mergeFrom, setMergeFrom] = useState<Customer | null>(null);
  const [mergeInto, setMergeInto] = useState("");
  const [preview, setPreview] = useState<BackfillGroup[] | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await axios.get("/api/customers");
      setList(res.data.data || []);
    } catch {
      showToast.error("Could not load customers");
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const shown = list.filter((c) =>
    [c.display_name, c.name_en, c.name_th, c.short_name_en, c.short_name_th].some((x) =>
      String(x || "").toLowerCase().includes(q.trim().toLowerCase())
    )
  );

  const saveEdit = async () => {
    if (!editing) return;
    try {
      await axios.patch(`/api/customers/${editing.id}`, editing);
      setEditing(null);
      load();
      showToast.success("Customer saved");
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } } };
      showToast.error(e.response?.data?.message || "Could not save");
    }
  };
  const doMerge = async () => {
    if (!mergeFrom || !mergeInto) return;
    try {
      const res = await axios.post(`/api/customers/${mergeFrom.id}`, { into: mergeInto });
      showToast.success(`Merged — moved ${res.data.data.moved_projects} project(s)`);
      setMergeFrom(null);
      setMergeInto("");
      load();
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } } };
      showToast.error(e.response?.data?.message || "Could not merge");
    }
  };
  const runBackfill = async (apply: boolean) => {
    setBusy(true);
    try {
      const res = await axios.post("/api/customers/backfill", { apply });
      if (apply) {
        showToast.success(`Created ${res.data.data.createdCustomers} customer(s), linked ${res.data.data.linkedProjects} project(s)`);
        setPreview(null);
        load();
      } else {
        setPreview(res.data.data.groups);
      }
    } catch {
      showToast.error("Failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
        <p className="mb-2">Build the customer list from existing project customer names (names that differ only by case or Co., Ltd. are merged)</p>
        <div className="flex gap-2">
          <button type="button" disabled={busy} onClick={() => runBackfill(false)} className="rounded-md border border-slate-200 bg-white px-3 py-1.5 font-medium hover:bg-slate-100">
            Preview
          </button>
          {preview && preview.length > 0 && (
            <button type="button" disabled={busy} onClick={() => runBackfill(true)} className="rounded-md bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-700">
              Create {preview.filter((g) => !g.existing_customer).length} customer(s)
            </button>
          )}
        </div>
        {preview && (
          <ul className="mt-2 max-h-48 overflow-y-auto space-y-0.5">
            {preview.length === 0 && <li>Every project already has a customer</li>}
            {preview.map((g) => (
              <li key={g.key}>
                <span className="font-medium text-slate-800">{g.name}</span> · {g.project_count} project(s)
                {g.variants.length > 1 && <span className="text-slate-400"> (merges: {g.variants.join(" / ")})</span>}
                {g.existing_customer && <span className="text-emerald-600"> · links to existing customer</span>}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="relative max-w-sm">
        <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
        <input className={`${inputCls} pl-7`} placeholder="Search customers" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      <div className="max-h-[420px] overflow-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="sticky top-0 bg-white">
            <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
              <th className="py-2 pr-3 font-medium" title="Enter an English or a Thai name">
                English name <RequiredMark />
              </th>
              <th className="py-2 pr-3 font-medium">Short (EN)</th>
              <th className="py-2 pr-3 font-medium" title="Enter an English or a Thai name">
                Thai name <RequiredMark />
              </th>
              <th className="py-2 pr-3 font-medium">Short (TH)</th>
              <th className="py-2 pr-3 text-right font-medium">Projects</th>
              <th />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {shown.map((c) =>
              editing?.id === c.id ? (
                <tr key={c.id} className="bg-emerald-50/40">
                  {(["name_en", "short_name_en", "name_th", "short_name_th"] as const).map((k) => (
                    <td key={k} className="py-1.5 pr-2">
                      <input className={inputCls} value={editing[k] || ""} onChange={(e) => setEditing({ ...editing, [k]: e.target.value })} />
                    </td>
                  ))}
                  <td />
                  <td className="whitespace-nowrap py-1.5 text-right text-xs">
                    <button
                      type="button"
                      onClick={saveEdit}
                      disabled={hasBlank(editing.name_en) && hasBlank(editing.name_th)}
                      title="Enter an English or a Thai name"
                      className="mr-2 font-medium text-emerald-700 disabled:opacity-40"
                    >
                      Save
                    </button>
                    <button type="button" onClick={() => setEditing(null)} className="text-slate-500">Cancel</button>
                  </td>
                </tr>
              ) : (
                <tr key={c.id}>
                  <td className="py-2 pr-3 text-slate-800">{c.name_en || "-"}</td>
                  <td className="py-2 pr-3 text-slate-600">{c.short_name_en || "-"}</td>
                  <td className="py-2 pr-3 text-slate-600">{c.name_th || "-"}</td>
                  <td className="py-2 pr-3 text-slate-600">{c.short_name_th || "-"}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{c.project_count}</td>
                  <td className="whitespace-nowrap py-2 text-right text-xs">
                    <button type="button" onClick={() => setEditing(c)} className="mr-2 text-emerald-700">Edit</button>
                    <button type="button" onClick={() => setMergeFrom(c)} className="text-slate-500">Merge into…</button>
                  </td>
                </tr>
              )
            )}
          </tbody>
        </table>
      </div>

      {mergeFrom && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs">
          <span>
            Merge <b>{mergeFrom.display_name}</b> ({mergeFrom.project_count} project(s)) into
          </span>
          <select className={selectCls} value={mergeInto} onChange={(e) => setMergeInto(e.target.value)}>
            <option value="">— Choose target customer —</option>
            {list.filter((c) => c.id !== mergeFrom.id).map((c) => (
              <option key={c.id} value={c.id}>{c.display_name}</option>
            ))}
          </select>
          <button type="button" disabled={!mergeInto} onClick={doMerge} className="rounded-md bg-amber-600 px-3 py-1.5 font-medium text-white disabled:opacity-50">
            Merge (removes this entry)
          </button>
          <button type="button" onClick={() => setMergeFrom(null)} className="text-slate-500">Cancel</button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
type Health = {
  projects_total: number;
  projects_without_department: { project_code: string; raw: string; unmatched: string[] }[];
  projects_without_manager: string[];
  projects_without_customer: number;
  users_without_department: string[];
  users_with_unknown_role: string[];
  task_parent_cycles?: { project: string; tasks: string[] }[];
  line_quota: { limit: number | null; used: number; remaining: number | null } | null;
};

function HealthItem({ label, items }: { label: string; items: string[] }) {
  return (
    <div className="rounded-lg border border-slate-200 p-3">
      <div className="flex items-center justify-between text-sm">
        <span className="text-slate-700">{label}</span>
        <span className={`tabular-nums font-semibold ${items.length ? "text-amber-600" : "text-emerald-600"}`}>{items.length}</span>
      </div>
      {items.length > 0 && <p className="mt-1 line-clamp-3 text-[11px] text-slate-500">{items.join(", ")}</p>}
    </div>
  );
}

function DataHealth() {
  const [h, setH] = useState<Health | null>(null);
  const load = useCallback(async () => {
    try {
      const res = await axios.get("/api/admin/data-health");
      setH(res.data.data);
    } catch {
      showToast.error("Could not run the data check");
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);


  const q = h?.line_quota;
  const pct = q && q.limit ? Math.round((q.used / q.limit) * 100) : null;

  return (
    <div className="space-y-4">
      {!h ? (
        <p className="text-sm text-slate-400">Checking…</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <HealthItem label="Projects without a department / unmatched department" items={h.projects_without_department.map((p) => `${p.project_code}${p.raw ? ` (${p.raw})` : ""}`)} />
          <HealthItem label="Projects without a responsible person" items={h.projects_without_manager} />
          <HealthItem label="Users without a department" items={h.users_without_department} />
          <HealthItem label="Users whose role is not in the Role table" items={h.users_with_unknown_role} />
          <HealthItem
            label="Tasks whose parent chain loops (clear one task's parent)"
            items={(h.task_parent_cycles || []).map((c) => `${c.project}: ${c.tasks.join(" → ")}`)}
          />
          <div className="rounded-lg border border-slate-200 p-3 text-sm">
            <div className="flex justify-between">
              <span className="text-slate-700">Projects without a linked customer</span>
              <span className="font-semibold tabular-nums text-slate-700">{h.projects_without_customer} / {h.projects_total}</span>
            </div>
            <p className="mt-1 text-[11px] text-slate-500">Link them from the “Customers” tab</p>
          </div>
          <div className="rounded-lg border border-slate-200 p-3 text-sm">
            <div className="flex justify-between">
              <span className="text-slate-700">LINE quota this month</span>
              <span className={`font-semibold tabular-nums ${pct !== null && pct >= 80 ? "text-red-600" : "text-slate-700"}`}>
                {q ? (q.limit === null ? `${q.used} (unlimited)` : `${q.used} / ${q.limit}`) : "Unavailable"}
              </span>
            </div>
            <p className="mt-1 text-[11px] text-slate-500">Counts only messages the system sends; 20% is reserved for machine-stopped alerts</p>
          </div>
        </div>
      )}
      <div className="rounded-lg border border-slate-200 p-3">
        <p className="mb-2 text-sm text-slate-700">Project status does not match task progress</p>
        <ResyncProjectStatusButton />
      </div>
    </div>
  );
}
