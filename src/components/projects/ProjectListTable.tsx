"use client";
import { shortPersonName } from "@/utils/personName";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import axios from "axios";
import { ManagerMultiSelect } from "@/components/projects/ManagerMultiSelect";
import { Lock } from "lucide-react";
import { getStatusColor } from "@/utils";
import { formatDateDDMMYYYY } from "@/utils/date";
import { EditProjectButton } from "@/components/projects/EditProjectButton";
import { DeleteProjectButton } from "@/components/projects/DeleteProjectButton";

type Row = Record<string, any>;

/**
 * มุมมองรายการแบบกระชับ (ค่าเริ่มต้นของหน้า Projects) — รองรับโปรเจกต์จำนวนมาก
 * จอใหญ่: ตาราง 1 แถวต่อโปรเจกต์ · มือถือ: แถวสั้น 3 บรรทัด
 */
export function ProjectListTable({
  projects,
  users,
  departments,
  canBulk = false,
}: {
  projects: Row[];
  users: Row[];
  departments: Row[];
  /** แสดงช่องติ๊กเลือกหลายโปรเจกต์เพื่อกำหนดผู้รับผิดชอบพร้อมกัน */
  canBulk?: boolean;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<string[]>([]);
  const [bulkManagers, setBulkManagers] = useState<string[]>([]);
  const [bulkMode, setBulkMode] = useState<"add" | "replace">("add");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkMsg, setBulkMsg] = useState("");
  const editable = projects.filter((p) => !p._locked).map((p) => String(p.id));
  const allOn = editable.length > 0 && editable.every((id) => selected.includes(id));
  const toggleRow = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const applyBulk = async () => {
    setBulkBusy(true);
    setBulkMsg("");
    try {
      const res = await axios.post("/api/projects/bulk-managers", {
        projectIds: selected,
        managerIds: bulkManagers,
        mode: bulkMode,
      });
      setBulkMsg(res.data?.message || "Saved");
      setSelected([]);
      setBulkManagers([]);
      router.refresh();
    } catch (e: unknown) {
      const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setBulkMsg(msg || "Could not save");
    } finally {
      setBulkBusy(false);
    }
  };
  const managerNames = (p: Row) =>
    ((p._managerIds as string[]) || [])
      .map((id) => {
        const u = users.find((x) => String(x.id) === id || String(x.emp_id) === id);
        return u ? shortPersonName(u) : id;
      })
      .join(", ");
  const deptNames = (p: Row) =>
    ((p._deptCodes as string[]) || [])
      .map((c) => departments.find((d) => String(d.department_id) === c || String(d.id) === c)?.name || c)
      .join(", ");
  const href = (p: Row) => `/projects/${encodeURIComponent(p.id)}`;

  return (
    <>
    {canBulk && selected.length === 0 && !bulkMsg && (
      <p className="mb-2 hidden text-xs text-slate-500 md:block">
        Tip: tick the boxes to set the responsible person for several projects at once.
      </p>
    )}
    {canBulk && (selected.length > 0 || bulkMsg) && (
      <div className="sticky top-2 z-20 mb-2 hidden rounded-xl border border-emerald-200 bg-emerald-50 p-3 shadow-sm md:block">
        {selected.length > 0 ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold text-emerald-900">
                Set the responsible person for {selected.length} selected project{selected.length > 1 ? "s" : ""}
              </p>
              <button type="button" onClick={() => setSelected([])} className="text-sm text-slate-500 hover:underline">
                Cancel
              </button>
            </div>
            <div className="grid gap-3 lg:grid-cols-[1fr_auto_auto] lg:items-end">
              <div>
                <span className="mb-1 block text-xs font-medium text-slate-600">1. Choose people</span>
                <ManagerMultiSelect users={users as never} value={bulkManagers} onChange={setBulkManagers} />
              </div>
              <label>
                <span className="mb-1 block text-xs font-medium text-slate-600">2. Keep current people?</span>
                <select
                  value={bulkMode}
                  onChange={(e) => setBulkMode(e.target.value as "add" | "replace")}
                  className="rounded-md border border-slate-200 bg-white px-2 py-2 text-sm"
                >
                  <option value="add">Keep them and add these</option>
                  <option value="replace">Replace them with these</option>
                </select>
              </label>
              <div>
                <span className="mb-1 block text-xs font-medium text-slate-600">3. Save</span>
                <button
                  type="button"
                  disabled={bulkBusy || bulkManagers.length === 0}
                  onClick={applyBulk}
                  title={bulkManagers.length === 0 ? "Choose at least one person first" : undefined}
                  className="rounded-md bg-emerald-600 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {bulkBusy ? "Saving…" : `Assign to ${selected.length} project${selected.length > 1 ? "s" : ""}`}
                </button>
              </div>
            </div>
            {bulkMsg && <p className="text-xs text-rose-600">{bulkMsg}</p>}
          </div>
        ) : (
          <div className="flex items-center justify-between text-sm text-emerald-800">
            {bulkMsg}
            <button type="button" onClick={() => setBulkMsg("")} className="text-xs text-slate-500 hover:underline">Dismiss</button>
          </div>
        )}
      </div>
    )}
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      {/* มือถือ */}
      <ul className="divide-y divide-slate-100 md:hidden">
        {projects.map((p) => {
          const overdue = p.status === "OVER DUE";
          return (
            <li key={p.id}>
              <Link href={href(p)} className="block px-3 py-2.5 active:bg-slate-50">
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: p.color || "#10b981" }} />
                  <span className="font-mono text-xs font-semibold text-emerald-700">{p.project_code}</span>
                  <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${getStatusColor(p.status)}`}>{p.status}</span>
                  {p._locked && <Lock className="ml-auto h-3 w-3 text-slate-400" aria-label="Other department" />}
                </div>
                <p className="mt-0.5 truncate text-sm font-medium text-slate-800">{p.project_name}</p>
                <p className="truncate text-[11px] text-slate-500">
                  {[p.client_name, p.end_date ? `Due ${formatDateDDMMYYYY(p.end_date)}` : null, managerNames(p)].filter(Boolean).join(" · ")}
                </p>
                {overdue && <p className="text-[11px] font-medium text-rose-600">Overdue</p>}
              </Link>
            </li>
          );
        })}
      </ul>

      {/* จอใหญ่ */}
      <table className="hidden w-full text-sm md:table">
        <thead className="sticky top-0 z-10 bg-slate-50 text-left text-xs text-slate-500">
          <tr>
            {canBulk && (
              <th className="w-8 px-3 py-2">
                <input
                  type="checkbox"
                  aria-label="Select all projects on this page"
                  title="Select projects to set their responsible person in one go"
                  checked={allOn}
                  onChange={() => setSelected(allOn ? [] : editable)}
                />
              </th>
            )}
            <th className="px-3 py-2 font-medium">Code</th>
            <th className="px-3 py-2 font-medium">Project / customer</th>
            <th className="px-3 py-2 font-medium">Status</th>
            <th className="hidden px-3 py-2 font-medium lg:table-cell">Start</th>
            <th className="px-3 py-2 font-medium">Due</th>
            <th className="hidden px-3 py-2 font-medium xl:table-cell">Responsible</th>
            <th className="hidden px-3 py-2 font-medium xl:table-cell">Department</th>
            <th className="w-20 px-3 py-2" />
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {projects.map((p) => {
            const overdue = p.status === "OVER DUE";
            return (
              <tr key={p.id} className={`group hover:bg-emerald-50/40 ${selected.includes(String(p.id)) ? "bg-emerald-50/60" : ""}`}>
                {canBulk && (
                  <td className="px-3 py-2">
                    {!p._locked && (
                      <input
                        type="checkbox"
                        aria-label={`Select ${p.project_code}`}
                        checked={selected.includes(String(p.id))}
                        onChange={() => toggleRow(String(p.id))}
                      />
                    )}
                  </td>
                )}
                <td className="whitespace-nowrap px-3 py-2">
                  <span className="flex items-center gap-2">
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: p.color || "#10b981" }} />
                    <Link href={href(p)} className="font-mono text-xs font-semibold text-emerald-700 hover:underline">
                      {p.project_code}
                    </Link>
                  </span>
                </td>
                <td className="max-w-[420px] px-3 py-2">
                  <Link href={href(p)} className="block truncate font-medium text-slate-800 group-hover:text-emerald-700" title={p.project_name}>
                    {p.project_name}
                  </Link>
                  {p.client_name && <span className="block truncate text-xs text-slate-500">{p.client_name}</span>}
                </td>
                <td className="whitespace-nowrap px-3 py-2">
                  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${getStatusColor(p.status)}`}>{p.status}</span>
                </td>
                <td className="hidden whitespace-nowrap px-3 py-2 text-xs text-slate-600 lg:table-cell">
                  {formatDateDDMMYYYY(p.start_date) || "-"}
                </td>
                <td className={`whitespace-nowrap px-3 py-2 text-xs ${overdue ? "font-semibold text-rose-600" : "text-slate-600"}`}>
                  {formatDateDDMMYYYY(p.end_date) || "-"}
                </td>
                <td className="hidden max-w-[200px] truncate px-3 py-2 text-xs text-slate-600 xl:table-cell" title={managerNames(p)}>
                  {managerNames(p) || "-"}
                </td>
                <td className="hidden max-w-[160px] truncate px-3 py-2 text-xs text-slate-600 xl:table-cell">{deptNames(p) || "-"}</td>
                <td className="whitespace-nowrap px-3 py-1 text-right">
                  {p._locked ? (
                    <span title="Other department: summary view and issue reporting only" className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                      <Lock className="h-3 w-3" /> Other dept.
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 opacity-70 group-hover:opacity-100">
                      <EditProjectButton users={users as never} departments={departments as never} project={p as never} />
                      <DeleteProjectButton project={p as never} iconOnly />
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
    </>
  );
}
