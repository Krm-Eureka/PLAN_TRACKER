"use client";

import { useCallback, useEffect, useState } from "react";
import { History, Loader2 } from "lucide-react";
import { api } from "@/lib/axios";
import { formatDateTime } from "@/utils/date";
import { DiffViewer } from "@/components/shared/DiffViewer";
import type { HistoryEntityType } from "@/constants/audit";

type HistoryRow = {
  id: string;
  created_at: string;
  action: string | null;
  project_name: string | null;
  user_name: string | null;
  entity_type: string | null;
  source: string | null;
  details: unknown;
};

/**
 * ประวัติการแก้ไขของโปรเจกต์ / งาน / Issue (ใหม่ → เก่า, โหลดเพิ่มทีละหน้า)
 * สิทธิ์ตรวจที่ server: มองไม่เห็นรายการ → 404 → แสดงข้อความว่าไม่มีประวัติให้ดู
 */
export function AuditHistory({
  entityType,
  entityId,
  showSubject = false,
  className = "",
}: {
  entityType: HistoryEntityType;
  entityId: string;
  /** แสดงชื่อรายการ (ใช้ในประวัติของโปรเจกต์ที่รวมงาน/Issue) */
  showSubject?: boolean;
  className?: string;
}) {
  const [rows, setRows] = useState<HistoryRow[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");

  const base = `/api/audit/${entityType}/${encodeURIComponent(entityId)}`;

  const load = useCallback(
    async (cursor?: string) => {
      const res = await api.get(base, { params: cursor ? { cursor } : {} });
      return res.data as { data: HistoryRow[]; nextCursor: string | null };
    },
    [base]
  );

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    load()
      .then((r) => {
        if (!alive) return;
        setRows(r.data);
        setNext(r.nextCursor);
      })
      .catch((e) => {
        if (!alive) return;
        setRows([]);
        setNext(null);
        if (e?.response?.status !== 404) setError(e?.response?.data?.message || "Could not load the history");
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [load]);

  const more = async () => {
    if (!next) return;
    setLoadingMore(true);
    try {
      const r = await load(next);
      setRows((prev) => [...prev, ...r.data]);
      setNext(r.nextCursor);
    } catch (e: unknown) {
      const err = e as { response?: { data?: { message?: string } } };
      setError(err?.response?.data?.message || "Could not load the history");
    } finally {
      setLoadingMore(false);
    }
  };

  if (loading) {
    return (
      <div className={`flex justify-center py-6 text-slate-400 ${className}`}>
        <Loader2 className="h-5 w-5 animate-spin" aria-label="Loading history" />
      </div>
    );
  }

  return (
    <div className={`space-y-2 ${className}`}>
      {error && <p className="text-sm text-rose-600">{error}</p>}
      {rows.length === 0 && !error ? (
        <p className="flex items-center justify-center gap-2 py-6 text-sm text-slate-400">
          <History className="h-4 w-4" /> No change history yet
        </p>
      ) : (
        <ol className="space-y-2" aria-label="Change history">
          {rows.map((r) => (
            <li key={r.id} className="rounded-lg border border-slate-100 bg-white p-2.5">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs">
                <span className="font-mono font-medium text-slate-700">{r.action}</span>
                {showSubject && r.project_name && <span className="text-slate-600">{r.project_name}</span>}
                <span className="text-slate-400">
                  by {r.user_name || "System"} · {formatDateTime(r.created_at)}
                  {r.source && r.source !== "WEB" ? ` · ${r.source}` : ""}
                </span>
              </div>
              <DiffViewer details={r.details} className="mt-1.5" />
            </li>
          ))}
        </ol>
      )}
      {next && (
        <button
          type="button"
          onClick={more}
          disabled={loadingMore}
          className="w-full rounded-md border border-slate-200 py-1.5 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-50"
        >
          {loadingMore ? "Loading…" : "Load older changes"}
        </button>
      )}
    </div>
  );
}
