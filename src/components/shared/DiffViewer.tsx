"use client";

import { readAuditDetails } from "@/utils/auditDiff";

/** ค่าหนึ่งค่าในรูปที่อ่านง่าย (null/ว่าง → —, object → JSON) */
export function formatAuditValue(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return JSON.stringify(v);
}

/**
 * แสดงรายละเอียดของ log หนึ่งรายการ: ช่องที่เปลี่ยน (ก่อน → หลัง), เหตุผล, ข้อมูลประกอบ
 * รองรับทั้ง details v2 และรูปแบบเก่า { field: { from, to } }
 */
export function DiffViewer({ details, className = "" }: { details: unknown; className?: string }) {
  const { changes, reason, meta } = readAuditDetails(details);
  const metaEntries = Object.entries(meta);
  if (!changes.length && !reason && !metaEntries.length) return null;

  return (
    <div className={`space-y-1.5 rounded bg-slate-50 p-2 text-xs text-slate-600 ${className}`}>
      {reason && (
        <p>
          <span className="font-medium text-slate-500">Reason: </span>
          <span className="whitespace-pre-wrap break-words">{reason}</span>
        </p>
      )}
      {changes.length > 0 && (
        <table className="w-full table-fixed">
          <thead className="sr-only">
            <tr>
              <th>Field</th>
              <th>Before</th>
              <th>After</th>
            </tr>
          </thead>
          <tbody>
            {changes.map((c) => (
              <tr key={c.field} className="align-top">
                <td className="w-1/4 py-0.5 pr-2 font-medium text-slate-500 break-words">{c.field}</td>
                <td className="py-0.5 pr-2 text-slate-400 line-through decoration-slate-300 break-all">{formatAuditValue(c.before)}</td>
                <td className="py-0.5 text-slate-800 break-all">
                  <span aria-hidden className="mr-1 text-slate-400">→</span>
                  {formatAuditValue(c.after)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {metaEntries.length > 0 && (
        <dl className="space-y-0.5">
          {metaEntries.map(([k, v]) => (
            <div key={k} className="flex gap-2">
              <dt className="shrink-0 font-medium text-slate-500">{k}:</dt>
              <dd className="break-all">{formatAuditValue(v)}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
