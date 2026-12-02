"use client";

import { Fragment, useState } from "react";
import { Loader2 } from "lucide-react";
import { formatDateTime } from "@/utils/date";
import { DiffViewer } from "@/components/shared/DiffViewer";
import type { ActivityRow } from "./types";

/** ตาราง Activity log — คลิกแถวที่มีรายละเอียดเพื่อดูก่อน/หลัง; แถวใหม่จาก Live tail ถูกไฮไลต์ */
export function ActivityTable({ rows, loading, fresh }: { rows: ActivityRow[]; loading: boolean; fresh: Set<string> }) {
  const [open, setOpen] = useState<string | null>(null);

  return (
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
                <Loader2 className="mx-auto h-5 w-5 animate-spin" aria-label="Loading" />
              </td>
            </tr>
          ) : rows.length === 0 ? (
            <tr>
              <td colSpan={6} className="px-3 py-8 text-center text-slate-400">No activity matches these filters</td>
            </tr>
          ) : (
            rows.map((r) => {
              const expandable = r.details != null;
              const isOpen = open === r.id;
              return (
                <Fragment key={r.id}>
                  <tr
                    className={`align-top ${expandable ? "cursor-pointer hover:bg-slate-50" : ""} ${fresh.has(r.id) ? "bg-emerald-50/60" : ""}`}
                    onClick={() => expandable && setOpen(isOpen ? null : r.id)}
                    aria-expanded={expandable ? isOpen : undefined}
                  >
                    <td className="whitespace-nowrap px-3 py-2 text-xs text-slate-500">{formatDateTime(r.created_at, { seconds: true })}</td>
                    <td className="px-3 py-2">
                      <div className="text-slate-800">{r.user_name || "System"}</div>
                      {r.user_email && <div className="text-[11px] text-slate-400">{r.user_email}</div>}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 font-mono text-xs text-slate-700">{r.action}</td>
                    <td className="px-3 py-2 text-slate-700">
                      {r.project_name || "-"}
                      {expandable && !isOpen && <div className="text-[11px] text-emerald-700">Details ▸</div>}
                    </td>
                    <td className="hidden px-3 py-2 text-xs text-slate-500 md:table-cell">{r.entity_type || "-"}</td>
                    <td className="hidden px-3 py-2 text-xs text-slate-500 md:table-cell">{r.source || "-"}</td>
                  </tr>
                  {isOpen && (
                    <tr>
                      <td colSpan={6} className="px-3 pb-3">
                        <DiffViewer details={r.details} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}
