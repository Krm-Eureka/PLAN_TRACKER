"use client";

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Download, Radio } from "lucide-react";
import { api } from "@/lib/axios";
import { useUrlFilters } from "@/hooks/useUrlFilters";
import { useLiveTail, type TailResponse } from "@/hooks/useLiveTail";
import { LIVE_TAIL_INTERVAL_MS, AUDIT_EXPORT_MAX_ROWS } from "@/constants/audit";
import { ActivityFilters } from "@/components/settings/activity/ActivityFilters";
import { ActivityTable } from "@/components/settings/activity/ActivityTable";
import { SavedViewsMenu } from "@/components/shared/SavedViewsMenu";
import { SAVED_VIEW_PARAM } from "@/constants/savedViews";
import {
  ACTIVITY_FILTER_KEYS,
  type ActivityFilterOptions,
  type ActivityFilters as Filters,
  type ActivityRow,
} from "@/components/settings/activity/types";

const PAGE_SIZE = 50;

function queryOf(filters: Filters, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams();
  Object.entries({ ...filters, ...extra }).forEach(([k, v]) => v && p.set(k, v));
  return p.toString();
}

/**
 * Audit Trail ทั้งระบบ (แอดมิน / view_scope GLOBAL): กรอง, โหลดย้อนหลัง, Live tail, ดาวน์โหลด CSV/Excel
 * ตัวกรองอยู่ใน URL — แชร์ลิงก์ได้
 */
export function ActivityLog() {
  const [filters, setFilters] = useUrlFilters(ACTIVITY_FILTER_KEYS);
  const sp = useSearchParams();
  // เปิดแท็บโดยไม่มีตัวกรองและไม่ได้เลือก view → ใช้ view เริ่มต้น (ตัดสินครั้งเดียวตอนเปิดแท็บ)
  const [applyDefault] = useState(() => !sp.get(SAVED_VIEW_PARAM) && ACTIVITY_FILTER_KEYS.every((k) => !sp.get(k)));
  const [rows, setRows] = useState<ActivityRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [headCursor, setHeadCursor] = useState<string | null>(null);
  const [options, setOptions] = useState<ActivityFilterOptions>({ actions: [], actors: [] });
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [live, setLive] = useState(false);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api
      .get(`/api/admin/activity?${queryOf(filters, { limit: String(PAGE_SIZE) })}`)
      .then((res) => {
        if (!alive) return;
        setRows(res.data.data);
        setNextCursor(res.data.nextCursor);
        setHeadCursor(res.data.headCursor ?? null);
        if (res.data.filters) setOptions(res.data.filters);
        setFresh(new Set());
        setError("");
      })
      .catch((e) => alive && setError(e?.response?.data?.message || "Could not load the activity log"))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [filters, reloadKey]);

  const loadMore = async () => {
    if (!nextCursor) return;
    setLoadingMore(true);
    try {
      const res = await api.get(`/api/admin/activity?${queryOf(filters, { cursor: nextCursor, limit: String(PAGE_SIZE) })}`);
      setRows((prev) => {
        const seen = new Set(prev.map((r) => r.id));
        return [...prev, ...(res.data.data as ActivityRow[]).filter((r) => !seen.has(r.id))];
      });
      setNextCursor(res.data.nextCursor);
    } catch (e: unknown) {
      const err = e as { response?: { data?: { message?: string } } };
      setError(err?.response?.data?.message || "Could not load more entries");
    } finally {
      setLoadingMore(false);
    }
  };

  const fetchSince = useCallback(
    async (since: string) => (await api.get(`/api/admin/activity/tail?${queryOf(filters, { since })}`)).data as TailResponse<ActivityRow>,
    [filters]
  );

  useLiveTail<ActivityRow>({
    enabled: live && !loading,
    cursor: headCursor,
    intervalMs: LIVE_TAIL_INTERVAL_MS,
    fetchSince,
    onRows: (newRows, truncated) => {
      if (truncated) {
        // มีรายการใหม่มากเกินกว่าจะต่อหัวตาราง → โหลดหน้าแรกใหม่
        setReloadKey((k) => k + 1);
        return;
      }
      setRows((prev) => {
        const seen = new Set(prev.map((r) => r.id));
        return [...newRows.filter((r) => !seen.has(r.id)), ...prev];
      });
      setFresh((prev) => new Set([...prev, ...newRows.map((r) => r.id)]));
    },
    onError: () => setError("Live updates paused: could not reach the server"),
  });

  return (
    <div className="space-y-3">
      <ActivityFilters value={filters} options={options} onApply={(next) => setFilters({ ...next })} />

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => {
            setError("");
            setLive((v) => !v);
          }}
          aria-pressed={live}
          className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-sm ${
            live ? "border-emerald-300 bg-emerald-50 text-emerald-700" : "border-slate-200 text-slate-700 hover:bg-slate-50"
          }`}
        >
          <Radio className={`h-4 w-4 ${live ? "animate-pulse" : ""}`} />
          {live ? "Live: on" : "Live: off"}
        </button>
        {live && <span className="text-xs text-slate-400">Checks every {LIVE_TAIL_INTERVAL_MS / 1000}s while this tab is open</span>}
        <span className="ml-auto flex gap-2">
          <SavedViewsMenu page="activity" applyDefault={applyDefault} />
          {(["csv", "xlsx"] as const).map((f) => (
            <a
              key={f}
              href={`/api/admin/activity/export?${queryOf(filters, { format: f })}`}
              className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 px-3 text-sm text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-4 w-4" /> {f === "csv" ? "CSV" : "Excel"}
            </a>
          ))}
        </span>
      </div>

      {error && <p className="text-sm text-rose-600">{error}</p>}

      <ActivityTable rows={rows} loading={loading} fresh={fresh} />

      <div className="flex items-center justify-between text-xs text-slate-500">
        <span>
          {rows.length} shown · kept for 1 year · export up to {AUDIT_EXPORT_MAX_ROWS.toLocaleString()} rows
        </span>
        {nextCursor && !loading && (
          <button
            type="button"
            onClick={loadMore}
            disabled={loadingMore}
            className="rounded border border-slate-200 px-3 py-1 hover:bg-slate-50 disabled:opacity-40"
          >
            {loadingMore ? "Loading…" : "Load older"}
          </button>
        )}
      </div>
    </div>
  );
}
