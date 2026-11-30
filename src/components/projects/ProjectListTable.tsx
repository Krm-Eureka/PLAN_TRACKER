"use client";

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
      setBulkMsg(res.data?.message || "บันทึกแล้ว");
      setSelected([]);
      setBulkManagers([]);
      router.refresh();
    } catch (e: unknown) {
      const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setBulkMsg(msg || "บันทึกไม่สำเร็จ");
    } finally {
      setBulkBusy(false);
    }
  };
  const managerNames = (p: Row) =>
    ((p._managerIds as string[]) || [])
      .map((id) => {
        const u = users.find((x) => String(x.id) === id || String(x.emp_id) === id);
        return u ? u.nickname || u.name_th || u.name_en || u.email : id;
      })
      .join(", ");
  const deptNames = (p: Row) =>
    ((p._deptCodes as string[]) || [])
      .map((c) => departments.find((d) => String(d.department_id) === c || String(d.id) === c)?.name || c)
      .join(", ");
  const href = (p: Row) => `/projects/${encodeURIComponent(p.id)}`;

  return (
    <>
    {canBulk && (selected.length > 0 || bulkMsg) && (
      <div className="sticky top-2 z-20 mb-2 hidden rounded-xl border border-emerald-200 bg-emerald-50 p-3 shadow-sm md:block">
        {selected.length > 0 ? (
          <div className="flex flex-wrap items-start gap-3">
            <div className="pt-1.5 text-sm font-medium text-emerald-800">เลือก {selected.length} โปรเจกต์</div>
            <div className="min-w-[280px] flex-1">
              <ManagerMultiSelect users={users as never} value={bulkManagers} onChange={setBulkManagers} />
            </div>
            <select
              value={bulkMode}
              onChange={(e) => setBulkMode(e.target.value as "add" | "replace")}
              className="rounded-md border border-slate-200 bg-white px-2 py-1.5 text-sm"
              aria-label="วิธีกำหนด"
            >
              <option value="add">เพิ่มต่อจากคนเดิม</option>
              <option value="replace">แทนที่คนเดิมทั้งหมด</option>
            </select>
            <button
              type="button"
              disabled={bulkBusy || bulkManagers.length === 0}
              onClick={applyBulk}
              className="rounded-md bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {bulkBusy ? "กำลังบันทึก…" : "กำหนดผู้รับผิดชอบ"}
            </button>
            <button type="button" onClick={() => setSelected([])} className="px-2 py-1.5 text-sm text-slate-500 hover:underline">
              ยกเลิก
            </button>
            {bulkMsg && <p className="w-full text-xs text-rose-600">{bulkMsg}</p>}
          </div>
        ) : (
          <div className="flex items-center justify-between text-sm text-emerald-800">
            {bulkMsg}
            <button type="button" onClick={() => setBulkMsg("")} className="text-xs text-slate-500 hover:underline">ปิด</button>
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
                  {p._locked && <Lock className="ml-auto h-3 w-3 text-slate-400" aria-label="แผนกอื่น" />}
                </div>
                <p className="mt-0.5 truncate text-sm font-medium text-slate-800">{p.project_name}</p>
                <p className="truncate text-[11px] text-slate-500">
                  {[p.client_name, p.end_date ? `ส่ง ${formatDateDDMMYYYY(p.end_date)}` : null, managerNames(p)].filter(Boolean).join(" · ")}
                </p>
                {overdue && <p className="text-[11px] font-medium text-rose-600">เลยกำหนด</p>}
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
                  aria-label="เลือกทุกโปรเจกต์ในหน้านี้"
                  checked={allOn}
                  onChange={() => setSelected(allOn ? [] : editable)}
                />
              </th>
            )}
            <th className="px-3 py-2 font-medium">รหัส</th>
            <th className="px-3 py-2 font-medium">โปรเจกต์ / ลูกค้า</th>
            <th className="px-3 py-2 font-medium">สถานะ</th>
            <th className="hidden px-3 py-2 font-medium lg:table-cell">เริ่ม</th>
            <th className="px-3 py-2 font-medium">กำหนดส่ง</th>
            <th className="hidden px-3 py-2 font-medium xl:table-cell">ผู้รับผิดชอบหลัก</th>
            <th className="hidden px-3 py-2 font-medium xl:table-cell">แผนก</th>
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
                        aria-label={`เลือก ${p.project_code}`}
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
                    <span title="แผนกอื่น: ดูข้อมูลสรุปและแจ้งปัญหาได้" className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                      <Lock className="h-3 w-3" /> แผนกอื่น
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
