"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Building2, Database, Plus, Search, ShieldCheck, Trash2, Users } from "lucide-react";
import { api as axios } from "@/lib/axios";
import { showToast } from "@/utils/toast";
import { ResyncProjectStatusButton } from "@/components/settings/ResyncProjectStatusButton";

type Scope = "GLOBAL" | "DEPT" | "OWNED" | "NONE";
const SCOPES: Scope[] = ["GLOBAL", "DEPT", "OWNED", "NONE"];
const SCOPE_LABEL: Record<Scope, string> = {
  GLOBAL: "ทั้งองค์กร",
  DEPT: "เฉพาะแผนก",
  OWNED: "เฉพาะของตัวเอง",
  NONE: "ไม่มีสิทธิ์",
};
const SCOPE_COLS = [
  { key: "view_scope", label: "ดูโปรเจกต์/งาน" },
  { key: "project_edit_scope", label: "แก้โปรเจกต์" },
  { key: "task_edit_scope", label: "แก้ task" },
  { key: "user_manage_scope", label: "จัดการผู้ใช้" },
] as const;

type RoleRow = {
  id: string;
  role_name: string;
  view_scope: string | null;
  project_edit_scope: string | null;
  task_edit_scope: string | null;
  user_manage_scope: string | null;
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
  { key: "roles", label: "Role และสิทธิ์", icon: ShieldCheck },
  { key: "users", label: "ผู้ใช้", icon: Users },
  { key: "customers", label: "ลูกค้า", icon: Building2 },
  { key: "data", label: "ดูแลข้อมูล", icon: Database },
] as const;

export function AdminPanel({
  users: initialUsers,
  departments,
  myUserId,
}: {
  users: AdminUser[];
  departments: AdminDept[];
  myUserId: string;
}) {
  const [tab, setTab] = useState<(typeof TABS)[number]["key"]>("roles");
  const [roles, setRoles] = useState<RoleRow[]>([]);

  const loadRoles = useCallback(async () => {
    try {
      const res = await axios.get("/api/roles");
      setRoles(res.data.data || []);
    } catch {
      showToast.error("โหลด role ไม่สำเร็จ");
    }
  }, []);
  useEffect(() => {
    loadRoles();
  }, [loadRoles]);

  return (
    <div className="rounded-xl border border-slate-200 bg-white">
      <div className="flex flex-wrap gap-1 border-b border-slate-100 p-2">
        {TABS.map((t) => (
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
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
function RoleManager({ roles, reload }: { roles: RoleRow[]; reload: () => void }) {
  const [newName, setNewName] = useState("");

  const update = async (role: RoleRow, key: string, value: string) => {
    try {
      await axios.patch(`/api/roles/${role.id}`, { [key]: value });
      showToast.success(`บันทึกสิทธิ์ ${role.role_name} แล้ว (มีผลภายใน 5 นาที)`);
      reload();
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } } };
      showToast.error(e.response?.data?.message || "บันทึกไม่สำเร็จ");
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
      showToast.error(e.response?.data?.message || "สร้าง role ไม่สำเร็จ");
    }
  };
  const remove = async (role: RoleRow) => {
    if (!confirm(`ลบ role "${role.role_name}"?`)) return;
    try {
      await axios.delete(`/api/roles/${role.id}`);
      reload();
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } } };
      showToast.error(e.response?.data?.message || "ลบไม่สำเร็จ");
    }
  };

  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-500">
        ทั้งองค์กร = ทุกแผนก · เฉพาะแผนก = แผนกของตัวเอง + โปรเจกต์ที่เกี่ยวข้อง · เฉพาะของตัวเอง = โปรเจกต์ที่เป็นผู้รับผิดชอบหรือได้รับ task
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
              <th className="py-2 pr-3 font-medium">Role</th>
              <th className="py-2 pr-3 text-right font-medium">ผู้ใช้</th>
              {SCOPE_COLS.map((c) => (
                <th key={c.key} className="py-2 pr-3 font-medium">{c.label}</th>
              ))}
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
                      aria-label={`${c.label} ของ ${r.role_name}`}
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
                <td className="py-2 text-right">
                  {r.user_count === 0 && (
                    <button type="button" aria-label={`ลบ ${r.role_name}`} onClick={() => remove(r)} className="text-slate-400 hover:text-red-600">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex max-w-sm gap-2">
        <input className={inputCls} placeholder="ชื่อ role ใหม่ เช่น QA Lead" value={newName} onChange={(e) => setNewName(e.target.value)} />
        <button type="button" onClick={create} className="inline-flex shrink-0 items-center gap-1 rounded-md bg-emerald-600 px-3 text-xs font-medium text-white hover:bg-emerald-700">
          <Plus className="h-3.5 w-3.5" /> เพิ่ม role
        </button>
      </div>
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

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return users.filter(
      (u) =>
        (!deptFilter || (u.department_id || "") === deptFilter) &&
        (!s || [u.name_th, u.name_en, u.email, u.position, u.role_system].some((x) => String(x || "").toLowerCase().includes(s)))
    );
  }, [users, q, deptFilter]);

  const save = async (u: AdminUser, patch: Partial<Pick<AdminUser, "role_system" | "department_id">>) => {
    try {
      const res = await axios.patch(`/api/users/${u.id}/access`, patch);
      setUsers((prev) => prev.map((x) => (x.id === u.id ? { ...x, ...res.data.data } : x)));
      showToast.success(`บันทึก ${u.name_th || u.email} แล้ว (มีผลภายใน 5 นาที)`);
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } } };
      showToast.error(e.response?.data?.message || "บันทึกไม่สำเร็จ");
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input className={`${inputCls} pl-7`} placeholder="ค้นหาชื่อ อีเมล ตำแหน่ง" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className={selectCls} value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)}>
          <option value="">ทุกแผนก</option>
          {departments.map((d) => (
            <option key={d.department_id} value={d.department_id}>{d.label}</option>
          ))}
        </select>
      </div>
      <div className="max-h-[480px] overflow-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="sticky top-0 bg-white">
            <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
              <th className="py-2 pr-3 font-medium">ชื่อ</th>
              <th className="py-2 pr-3 font-medium">ตำแหน่ง</th>
              <th className="py-2 pr-3 font-medium">แผนก</th>
              <th className="py-2 pr-3 font-medium">Role</th>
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
                    aria-label={`แผนกของ ${u.name_th}`}
                    className={selectCls}
                    value={u.department_id || ""}
                    onChange={(e) => save(u, { department_id: e.target.value })}
                  >
                    <option value="">— ไม่มี —</option>
                    {departments.map((d) => (
                      <option key={d.department_id} value={d.department_id}>{d.label}</option>
                    ))}
                  </select>
                </td>
                <td className="py-2 pr-3">
                  <select
                    aria-label={`role ของ ${u.name_th}`}
                    className={selectCls}
                    value={roles.find((r) => r.role_name.toLowerCase() === (u.role_system || "").toLowerCase())?.role_name || ""}
                    disabled={u.id === myUserId}
                    title={u.id === myUserId ? "เปลี่ยน role ของตัวเองไม่ได้" : undefined}
                    onChange={(e) => save(u, { role_system: e.target.value })}
                  >
                    <option value="" disabled>{u.role_system || "— เลือก —"}</option>
                    {roles.map((r) => (
                      <option key={r.id} value={r.role_name}>{r.role_name}</option>
                    ))}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-400">แสดง {shown.length} จาก {users.length} คน</p>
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
      showToast.error("โหลดรายชื่อลูกค้าไม่สำเร็จ");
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
      showToast.success("บันทึกลูกค้าแล้ว");
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } } };
      showToast.error(e.response?.data?.message || "บันทึกไม่สำเร็จ");
    }
  };
  const doMerge = async () => {
    if (!mergeFrom || !mergeInto) return;
    try {
      const res = await axios.post(`/api/customers/${mergeFrom.id}`, { into: mergeInto });
      showToast.success(`รวมแล้ว ย้าย ${res.data.data.moved_projects} โปรเจกต์`);
      setMergeFrom(null);
      setMergeInto("");
      load();
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } } };
      showToast.error(e.response?.data?.message || "รวมไม่สำเร็จ");
    }
  };
  const runBackfill = async (apply: boolean) => {
    setBusy(true);
    try {
      const res = await axios.post("/api/customers/backfill", { apply });
      if (apply) {
        showToast.success(`สร้างลูกค้า ${res.data.data.createdCustomers} ราย ผูก ${res.data.data.linkedProjects} โปรเจกต์`);
        setPreview(null);
        load();
      } else {
        setPreview(res.data.data.groups);
      }
    } catch {
      showToast.error("ไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
        <p className="mb-2">สร้างรายชื่อลูกค้าจากชื่อลูกค้าในโปรเจกต์เดิม (ชื่อที่ต่างแค่ตัวพิมพ์/Co., Ltd. จะรวมเป็นรายเดียว)</p>
        <div className="flex gap-2">
          <button type="button" disabled={busy} onClick={() => runBackfill(false)} className="rounded-md border border-slate-200 bg-white px-3 py-1.5 font-medium hover:bg-slate-100">
            ดูตัวอย่าง
          </button>
          {preview && preview.length > 0 && (
            <button type="button" disabled={busy} onClick={() => runBackfill(true)} className="rounded-md bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-700">
              ยืนยันสร้าง {preview.filter((g) => !g.existing_customer).length} ราย
            </button>
          )}
        </div>
        {preview && (
          <ul className="mt-2 max-h-48 overflow-y-auto space-y-0.5">
            {preview.length === 0 && <li>ทุกโปรเจกต์ผูกลูกค้าแล้ว</li>}
            {preview.map((g) => (
              <li key={g.key}>
                <span className="font-medium text-slate-800">{g.name}</span> · {g.project_count} โปรเจกต์
                {g.variants.length > 1 && <span className="text-slate-400"> (รวม: {g.variants.join(" / ")})</span>}
                {g.existing_customer && <span className="text-emerald-600"> · ผูกกับรายการเดิม</span>}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="relative max-w-sm">
        <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
        <input className={`${inputCls} pl-7`} placeholder="ค้นหาลูกค้า" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      <div className="max-h-[420px] overflow-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="sticky top-0 bg-white">
            <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
              <th className="py-2 pr-3 font-medium">ชื่ออังกฤษ</th>
              <th className="py-2 pr-3 font-medium">ชื่อย่อ EN</th>
              <th className="py-2 pr-3 font-medium">ชื่อไทย</th>
              <th className="py-2 pr-3 font-medium">ชื่อย่อ TH</th>
              <th className="py-2 pr-3 text-right font-medium">โปรเจกต์</th>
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
                    <button type="button" onClick={saveEdit} className="mr-2 font-medium text-emerald-700">บันทึก</button>
                    <button type="button" onClick={() => setEditing(null)} className="text-slate-500">ยกเลิก</button>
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
                    <button type="button" onClick={() => setEditing(c)} className="mr-2 text-emerald-700">แก้ไข</button>
                    <button type="button" onClick={() => setMergeFrom(c)} className="text-slate-500">รวมเข้ากับ…</button>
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
            รวม <b>{mergeFrom.display_name}</b> ({mergeFrom.project_count} โปรเจกต์) เข้ากับ
          </span>
          <select className={selectCls} value={mergeInto} onChange={(e) => setMergeInto(e.target.value)}>
            <option value="">— เลือกลูกค้าปลายทาง —</option>
            {list.filter((c) => c.id !== mergeFrom.id).map((c) => (
              <option key={c.id} value={c.id}>{c.display_name}</option>
            ))}
          </select>
          <button type="button" disabled={!mergeInto} onClick={doMerge} className="rounded-md bg-amber-600 px-3 py-1.5 font-medium text-white disabled:opacity-50">
            รวม (ลบรายการเดิม)
          </button>
          <button type="button" onClick={() => setMergeFrom(null)} className="text-slate-500">ยกเลิก</button>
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
      showToast.error("ตรวจข้อมูลไม่สำเร็จ");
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
        <p className="text-sm text-slate-400">กำลังตรวจ…</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <HealthItem label="โปรเจกต์ที่ยังไม่มีแผนก / แผนกจับคู่ไม่ได้" items={h.projects_without_department.map((p) => `${p.project_code}${p.raw ? ` (${p.raw})` : ""}`)} />
          <HealthItem label="โปรเจกต์ที่ยังไม่มีผู้รับผิดชอบหลัก" items={h.projects_without_manager} />
          <HealthItem label="ผู้ใช้ที่ยังไม่มีแผนก" items={h.users_without_department} />
          <HealthItem label="ผู้ใช้ที่ role ไม่ตรงกับตาราง Role" items={h.users_with_unknown_role} />
          <div className="rounded-lg border border-slate-200 p-3 text-sm">
            <div className="flex justify-between">
              <span className="text-slate-700">โปรเจกต์ที่ยังไม่ผูกลูกค้า</span>
              <span className="font-semibold tabular-nums text-slate-700">{h.projects_without_customer} / {h.projects_total}</span>
            </div>
            <p className="mt-1 text-[11px] text-slate-500">ผูกได้จากแท็บ “ลูกค้า”</p>
          </div>
          <div className="rounded-lg border border-slate-200 p-3 text-sm">
            <div className="flex justify-between">
              <span className="text-slate-700">โควต้า LINE เดือนนี้</span>
              <span className={`font-semibold tabular-nums ${pct !== null && pct >= 80 ? "text-red-600" : "text-slate-700"}`}>
                {q ? (q.limit === null ? `${q.used} (ไม่จำกัด)` : `${q.used} / ${q.limit}`) : "ตรวจไม่ได้"}
              </span>
            </div>
            <p className="mt-1 text-[11px] text-slate-500">นับเฉพาะข้อความที่ระบบส่งเอง สำรอง 20% ไว้แจ้งเครื่องหยุด</p>
          </div>
        </div>
      )}
      <div className="rounded-lg border border-slate-200 p-3">
        <p className="mb-2 text-sm text-slate-700">สถานะโปรเจกต์ไม่ตรงกับความคืบหน้าของ task</p>
        <ResyncProjectStatusButton />
      </div>
    </div>
  );
}
