"use client";
import { startNavProgress } from "@/components/layout/NavigationProgress";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useUrlFilters } from "@/hooks/useUrlFilters";
import { useDebouncedText } from "@/hooks/useDebouncedText";
import { formatFlag, formatList, parseFlag, parseList } from "@/utils/urlFilters";
import { SavedViewsMenu } from "@/components/shared/SavedViewsMenu";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CalendarDays, ChevronLeft, ChevronRight, LayoutGrid, MapPin, Plus, Printer, Search, Users, Video, X } from "lucide-react";
import {
  BOARD_CATEGORIES,
  UNASSIGNED,
  buildRangeBoard,
  buildWorkload,
  dateRange,
  splitAssignees,
  type BoardCategory,
  type BoardItem,
  type BoardTask,
  type RangeBoard,
} from "@/utils/weeklyBoard";
import { addDays, formatWeekKey, getIsoWeek, mondayOfIsoWeek, parseWeekKey, startOfIsoWeek, todayStr, weekDays } from "@/utils/week";
import { TASK_TYPES, getTaskType, type TaskTypeKey } from "@/constants/taskTypes";
import { api as axios } from "@/lib/axios";
import { PlanModal } from "@/components/calendar/PlanModal";
import { MeetingCard, PlanCard } from "@/components/weekly/CalendarItems";
import {
  meetingsByDay,
  monthsInRange,
  plansByDay,
  type DayMeeting,
  type DayPlan,
  type RawMeeting,
  type RawPlan,
} from "@/utils/calendarLayers";

export interface BoardUser {
  id: string;
  name_en: string | null;
  name_th: string | null;
  email: string | null;
}

export interface BoardProject {
  id: string;
  project_code: string;
  project_name: string;
  client_name?: string;
}

const LAYERS = ["tasks", "plans", "meetings"] as const;
type Layer = (typeof LAYERS)[number];
const CALENDAR_FILTER_KEYS = ["q", "assignee", "cat", "type", "keydays", "layers"] as const;
type DayExtras = { plans: DayPlan[]; meetings: DayMeeting[] };
const NO_EXTRAS: DayExtras = { plans: [], meetings: [] };

type View = "week" | "month" | "workload";

const CATEGORY_STYLE: Record<BoardCategory, { chip: string; card: string; dot: string }> = {
  overdue: { chip: "border-rose-200 bg-rose-50 text-rose-700", card: "border-l-rose-500 bg-rose-50/60", dot: "bg-rose-500" },
  progress: { chip: "border-sky-200 bg-sky-50 text-sky-700", card: "border-l-sky-500 bg-white", dot: "bg-sky-500" },
  review: { chip: "border-violet-200 bg-violet-50 text-violet-700", card: "border-l-violet-500 bg-white", dot: "bg-violet-500" },
  todo: { chip: "border-slate-200 bg-slate-50 text-slate-700", card: "border-l-slate-400 bg-white", dot: "bg-slate-400" },
  hold: { chip: "border-amber-200 bg-amber-50 text-amber-700", card: "border-l-amber-500 bg-amber-50/40", dot: "bg-amber-500" },
  done: { chip: "border-emerald-200 bg-emerald-50 text-emerald-700", card: "border-l-emerald-500 bg-emerald-50/40", dot: "bg-emerald-500" },
};

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const NO_TYPE = "none";

function dayLabel(date: string) {
  const [, m, d] = date.split("-").map(Number);
  return `${d} ${MONTHS_SHORT[m - 1]}`;
}

function weekRangeLabel(monday: string) {
  const sunday = addDays(monday, 6);
  const [y1, m1, d1] = monday.split("-").map(Number);
  const [y2, m2, d2] = sunday.split("-").map(Number);
  if (y1 !== y2) return `${d1} ${MONTHS_SHORT[m1 - 1]} ${y1} – ${d2} ${MONTHS_SHORT[m2 - 1]} ${y2}`;
  if (m1 !== m2) return `${d1} ${MONTHS_SHORT[m1 - 1]} – ${d2} ${MONTHS_SHORT[m2 - 1]} ${y2}`;
  return `${d1}–${d2} ${MONTHS_SHORT[m2 - 1]} ${y2}`;
}

function parseMonthKey(key: string | null): string | null {
  const m = /^(\d{4})-(\d{2})$/.exec(String(key || ""));
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return null;
  return `${m[1]}-${m[2]}`;
}

function shiftMonth(monthKey: string, delta: number) {
  const [y, m] = monthKey.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function lastDayOfMonth(monthKey: string) {
  const [y, m] = monthKey.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

function TypeCode({ type }: { type?: TaskTypeKey | null }) {
  const t = getTaskType(type);
  if (!t) return null;
  return (
    <span className={`shrink-0 rounded border px-1 text-[10px] font-semibold leading-4 ${t.chip}`} title={t.label}>
      {t.code}
    </span>
  );
}

export function WeeklyBoard({
  tasks,
  users = [],
  projects = [],
  team = "all",
  canSeeAll = false,
  teamUserIds = null,
}: {
  tasks: BoardTask[];
  users?: BoardUser[];
  projects?: BoardProject[];
  team?: "mine" | "all";
  canSeeAll?: boolean;
  /** null = ทุกแผนก; ไม่งั้นแสดงแผนงานของคนในรายชื่อนี้เท่านั้น */
  teamUserIds?: string[] | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const today = todayStr();
  const viewParam = searchParams.get("view");
  const view: View = viewParam === "month" || viewParam === "workload" ? viewParam : "week";
  const week = parseWeekKey(searchParams.get("week")) ?? getIsoWeek(today);
  const monday = mondayOfIsoWeek(week);
  const monthKey = parseMonthKey(searchParams.get("month")) ?? today.slice(0, 7);

  // ตัวกรองอยู่ใน URL (บันทึกเป็น Saved View ได้): ?q= &assignee= &cat=a,b &type=a,b &keydays=1|0 &layers=tasks,plans
  //   ค่าเริ่มต้นไม่ใส่ใน URL; layers ไม่ระบุ = แสดงทุกชั้น, "none" = ซ่อนทุกชั้น
  const [filters, setFilters] = useUrlFilters(CALENDAR_FILTER_KEYS, { shallow: true });
  const activeCategories = useMemo(
    () => new Set(parseList(filters.cat, BOARD_CATEGORIES.map((c) => c.key)) as BoardCategory[]),
    [filters.cat]
  );
  const activeTypes = useMemo(() => new Set(parseList(filters.type)), [filters.type]);
  const assignee = filters.assignee;
  // งานยาวหลายเดือนจะซ้ำทุกวัน → ถ้ามีงานเยอะ เริ่มที่ "Start/due days only"
  const keyDaysDefault = tasks.length > 40;
  const keyDaysOnly = parseFlag(filters.keydays, keyDaysDefault);
  const layers = useMemo(() => {
    if (!filters.layers) return { tasks: true, plans: true, meetings: true } as Record<Layer, boolean>;
    const shown = parseList(filters.layers, LAYERS);
    return { tasks: shown.includes("tasks"), plans: shown.includes("plans"), meetings: shown.includes("meetings") } as Record<Layer, boolean>;
  }, [filters.layers]);
  const setActiveCategories = (next: Set<BoardCategory>) => setFilters({ cat: formatList(next) });
  const setActiveTypes = (next: Set<string>) => setFilters({ type: formatList(next) });
  const setAssignee = (v: string) => setFilters({ assignee: v });
  const setKeyDaysOnly = (v: boolean) => setFilters({ keydays: formatFlag(v, keyDaysDefault) });
  const toggleLayer = (key: Layer) => {
    const next = { ...layers, [key]: !layers[key] };
    const shown = LAYERS.filter((l) => next[l]);
    setFilters({ layers: shown.length === LAYERS.length ? "" : shown.length ? formatList(shown) : "none" });
  };
  const commitQuery = useCallback((q: string) => setFilters({ q: q.trim() }), [setFilters]);
  const [queryInput, setQuery] = useDebouncedText(filters.q, commitQuery);
  const query = queryInput.trim();
  const [planModal, setPlanModal] = useState<{ date: Date; initial: RawPlan | null } | null>(null);

  const setParams = (changes: Record<string, string | null>) => {
    const params = new URLSearchParams(searchParams.toString());
    for (const [k, v] of Object.entries(changes)) {
      if (v === null) params.delete(k);
      else params.set(k, v);
    }
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const goToWeek = (mondayOfWeek: string) =>
    setParams({ week: mondayOfWeek === startOfIsoWeek(today) ? null : formatWeekKey(getIsoWeek(mondayOfWeek)) });
  const goToMonth = (key: string) => setParams({ month: key === today.slice(0, 7) ? null : key });
  const setView = (v: View) => setParams({ view: v === "week" ? null : v });

  const assignees = useMemo(
    () => [...new Set(tasks.flatMap((t) => splitAssignees(t.assignee_name)))].filter((n) => n !== UNASSIGNED).sort((a, b) => a.localeCompare(b)),
    [tasks]
  );

  // ตัวกรองคน / ค้นหา / ประเภท ใช้ก่อนสร้างบอร์ด ตัวนับจึงตรงกับสิ่งที่เห็น
  const filteredTasks = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tasks.filter((t) => {
      if (assignee && !splitAssignees(t.assignee_name).includes(assignee)) return false;
      if (activeTypes.size > 0 && !activeTypes.has(t.task_type || NO_TYPE)) return false;
      if (!q) return true;
      return [t.task_name, t.project_code, t.project_name, t.client_name, t.assignee_name].some((v) =>
        String(v || "").toLowerCase().includes(q)
      );
    });
  }, [tasks, assignee, query, activeTypes]);

  // ช่วงวันของแต่ละมุมมอง
  const monthStart = `${monthKey}-01`;
  const monthEnd = lastDayOfMonth(monthKey);
  const rangeDates =
    view === "month" ? dateRange(startOfIsoWeek(monthStart), addDays(startOfIsoWeek(monthEnd), 6)) : weekDays(monday);
  const board: RangeBoard = buildRangeBoard(filteredTasks, rangeDates, today);

  // ตัวนับของเดือน: นับเฉพาะวันในเดือนนั้น (ไม่รวมวันของเดือนข้างเคียงที่โผล่ในตาราง)
  const countBoard: RangeBoard =
    view === "month" ? buildRangeBoard(filteredTasks, dateRange(monthStart, monthEnd), today) : board;

  // ตัวนับประเภทงาน (ไม่สนตัวกรองประเภท เพื่อให้เห็นภาพรวม)
  const typeCounts = (() => {
    const unfiltered = tasks.filter((t) => {
      if (assignee && !splitAssignees(t.assignee_name).includes(assignee)) return false;
      const q = query.trim().toLowerCase();
      return !q || [t.task_name, t.project_code, t.project_name, t.client_name, t.assignee_name].some((v) => String(v || "").toLowerCase().includes(q));
    });
    const b = buildRangeBoard(unfiltered, view === "month" ? dateRange(monthStart, monthEnd) : weekDays(monday), today);
    const seen = new Map<string, string>();
    for (const d of b.days) for (const i of d.items) seen.set(i.task.id, i.task.task_type || NO_TYPE);
    const counts: Record<string, number> = {};
    for (const v of seen.values()) counts[v] = (counts[v] || 0) + 1;
    return counts;
  })();

  // ---- แผน (Plan) และประชุม (Google Calendar) ของเดือนที่อยู่ในช่วงที่แสดง ----
  const monthsKey = monthsInRange(rangeDates[0], rangeDates[rangeDates.length - 1]).join(",");
  const [layerData, setLayerData] = useState<{ key: string; plans: RawPlan[]; meetings: RawMeeting[]; meetingsFailed: boolean } | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  useEffect(() => {
    let cancelled = false;
    const months = monthsKey.split(",").filter(Boolean);
    (async () => {
      const results = await Promise.all(
        months.map(async (m) => {
          const [y, mo] = m.split("-").map(Number);
          const [pRes, eRes] = await Promise.all([
            axios.get(`/api/plans?year=${y}&month=${mo}`).catch(() => null),
            axios.get(`/api/calendar/events?year=${y}&month=${mo}`).catch(() => null),
          ]);
          return {
            plans: (pRes?.data?.data ?? []) as RawPlan[],
            meetings: (eRes?.data?.data ?? []) as RawMeeting[],
            meetingsFailed: !eRes,
          };
        })
      );
      if (cancelled) return;
      const planById = new Map<string, RawPlan>();
      for (const r of results) for (const pl of r.plans) planById.set(pl.id, pl);
      setLayerData({
        key: monthsKey,
        plans: [...planById.values()],
        meetings: results.flatMap((r) => r.meetings),
        meetingsFailed: results.some((r) => r.meetingsFailed),
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [monthsKey, reloadTick]);

  const layerLoading = layerData?.key !== monthsKey;
  const nameOf = (id: string) => {
    const u = users.find((x) => x.id === id);
    return u ? u.name_en || u.name_th || u.email || undefined : undefined;
  };
  const q = query.trim().toLowerCase();
  const planMap = plansByDay(
    (layerData?.plans ?? []).filter((pl) => {
      if (teamUserIds) {
        const ids = [pl.user_id || "", ...String(pl.companions || "").split(",").map((c) => c.trim())];
        if (!ids.some((id) => id && teamUserIds.includes(id))) return false;
      }
      const people = [pl.name || "", ...String(pl.companions || "").split(",").map((c) => nameOf(c.trim()) || "")];
      if (assignee && !people.includes(assignee)) return false;
      return !q || [pl.location, pl.plan_detail, ...people].some((v) => String(v || "").toLowerCase().includes(q));
    }),
    nameOf
  );
  const meetingMap = meetingsByDay(
    (layerData?.meetings ?? []).filter((m) => !q || [m.summary, m.location].some((v) => String(v || "").toLowerCase().includes(q)))
  );
  const extrasFor = (date: string): DayExtras => ({
    plans: layers.plans ? planMap.get(date) ?? [] : [],
    meetings: layers.meetings ? meetingMap.get(date) ?? [] : [],
  });
  const periodDates = view === "month" ? dateRange(monthStart, monthEnd) : weekDays(monday);
  const layerCounts = {
    plans: new Set(periodDates.flatMap((d) => (planMap.get(d) ?? []).map((x) => x.plan.id))).size,
    meetings: new Set(periodDates.flatMap((d) => (meetingMap.get(d) ?? []).map((x) => `${x.meeting.id}|${x.meeting.start}`))).size,
  };
  const openNewPlan = (date: string) => {
    const [y, m, d] = date.split("-").map(Number);
    setPlanModal({ date: new Date(y, m - 1, d), initial: null });
  };
  const openPlan = (pl: RawPlan) => {
    const [y, m, d] = String(pl.start_date || today).slice(0, 10).split("-").map(Number);
    setPlanModal({ date: new Date(y, m - 1, d), initial: pl });
  };
  const defaultPlanDate =
    today >= rangeDates[0] && today <= rangeDates[rangeDates.length - 1] && (view !== "month" || today.startsWith(monthKey))
      ? today
      : view === "month"
        ? monthStart
        : rangeDates[0];

  const isVisible = (item: BoardItem) =>
    (activeCategories.size === 0 || activeCategories.has(item.category)) && (!keyDaysOnly || item.kind !== "ongoing");

  const toggle = <T,>(set: Set<T>, v: T) => {
    const next = new Set(set);
    if (next.has(v)) next.delete(v);
    else next.add(v);
    return next;
  };

  const hasFilters = activeCategories.size > 0 || activeTypes.size > 0 || !!assignee || !!query || keyDaysOnly;
  const clearFilters = () => {
    setQuery("");
    setFilters({ cat: "", type: "", assignee: "", q: "", keydays: formatFlag(false, keyDaysDefault) });
  };

  const isCurrentPeriod = view === "month" ? monthKey === today.slice(0, 7) : monday === startOfIsoWeek(today);
  const [mY, mM] = monthKey.split("-").map(Number);
  const periodLabel = view === "month" ? `${MONTHS_FULL[mM - 1]} ${mY}` : `W${week.week} · ${weekRangeLabel(monday)}`;
  const goPrev = () => (view === "month" ? goToMonth(shiftMonth(monthKey, -1)) : goToWeek(addDays(monday, -7)));
  const goNext = () => (view === "month" ? goToMonth(shiftMonth(monthKey, 1)) : goToWeek(addDays(monday, 7)));
  const goNow = () => (view === "month" ? goToMonth(today.slice(0, 7)) : goToWeek(startOfIsoWeek(today)));

  const viewTabs: { key: View; label: string; icon: typeof LayoutGrid }[] = [
    { key: "week", label: "Week", icon: LayoutGrid },
    { key: "month", label: "Month", icon: CalendarDays },
    { key: "workload", label: "Workload", icon: Users },
  ];

  return (
    <div className="space-y-4">
      {/* หัวกระดาษตอนพิมพ์ */}
      <div className="hidden print:block">
        <h1 className="text-xl font-bold">Team Board · {periodLabel}</h1>
        <p className="text-xs text-slate-500">
          {countBoard.counts.all} tasks · {countBoard.projectCount} projects · printed {dayLabel(today)}
        </p>
      </div>

      {/* แถบควบคุม */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-sm print:hidden">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5" role="tablist" aria-label="View">
            {viewTabs.map(({ key, label, icon: Icon }) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={view === key}
                onClick={() => setView(key)}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition ${
                  view === key ? "bg-white text-emerald-700 shadow-sm" : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Icon className="w-4 h-4" />
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center rounded-lg border border-slate-200">
            <button type="button" onClick={goPrev} className="p-2 text-slate-600 hover:bg-slate-50 rounded-l-lg" aria-label="Previous">
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={goNow}
              disabled={isCurrentPeriod}
              className="px-3 py-1.5 text-sm font-medium text-slate-700 border-x border-slate-200 hover:bg-slate-50 disabled:text-slate-400 disabled:hover:bg-transparent"
            >
              {view === "month" ? "This month" : "This week"}
            </button>
            <button type="button" onClick={goNext} className="p-2 text-slate-600 hover:bg-slate-50 rounded-r-lg" aria-label="Next">
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <div className="min-w-0">
            <div className="text-base font-semibold text-slate-900">{periodLabel}</div>
            <div className="text-xs text-slate-500">
              {countBoard.counts.all} tasks · {countBoard.projectCount} projects
            </div>
          </div>

          <div className="ml-auto flex items-center gap-2">
            {view === "month" ? (
              <input
                type="month"
                value={monthKey}
                onChange={(e) => {
                  const k = parseMonthKey(e.target.value);
                  if (k) goToMonth(k);
                }}
                className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm text-slate-700"
                aria-label="Choose month"
              />
            ) : (
              <input
                type="week"
                value={formatWeekKey(week)}
                onChange={(e) => {
                  const picked = parseWeekKey(e.target.value);
                  if (picked) goToWeek(mondayOfIsoWeek(picked));
                }}
                className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm text-slate-700"
                aria-label="Choose week"
              />
            )}
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <Printer className="w-4 h-4" /> Print
            </button>
            <SavedViewsMenu page="calendar" applyDefault="when-empty" />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={queryInput}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search task / project code / customer / assignee"
              className="w-full rounded-lg border border-slate-200 py-1.5 pl-8 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
            />
          </div>
          {canSeeAll && (
            <div className="inline-flex overflow-hidden rounded-lg border border-slate-200 text-sm">
              {(["mine", "all"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => {
                    const params = new URLSearchParams(searchParams.toString());
                    if (t === "all") params.set("team", "all");
                    else params.delete("team");
                    startNavProgress();
                    router.push(`${pathname}?${params.toString()}`);
                  }}
                  className={`px-2.5 py-1.5 ${team === t ? "bg-emerald-600 text-white" : "bg-white text-slate-600 hover:bg-slate-50"}`}
                >
                  {t === "mine" ? "My department" : "All departments"}
                </button>
              ))}
            </div>
          )}
          <select
            value={assignee}
            onChange={(e) => setAssignee(e.target.value)}
            className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm text-slate-700"
            aria-label="Filter by assignee"
          >
            <option value="">Everyone</option>
            {assignees.map((a) => (
              <option key={a} value={a}>{a}</option>
            ))}
          </select>
          {view === "week" && (
            <label className="inline-flex items-center gap-1.5 text-sm text-slate-600 select-none">
              <input type="checkbox" checked={keyDaysOnly} onChange={(e) => setKeyDaysOnly(e.target.checked)} className="rounded border-slate-300" />
              Start/due days only
            </label>
          )}
          {hasFilters && (
            <button type="button" onClick={clearFilters} className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
              <X className="w-3.5 h-3.5" /> Clear filters
            </button>
          )}
        </div>

        {/* ชั้นข้อมูล */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-slate-400 w-14">Show</span>
          {([
            { key: "tasks", label: "Tasks", icon: LayoutGrid, on: "border-emerald-300 bg-emerald-50 text-emerald-800", count: countBoard.counts.all },
            { key: "plans", label: "Plans / site visits", icon: MapPin, on: "border-teal-300 bg-teal-50 text-teal-800", count: layerCounts.plans },
            { key: "meetings", label: "Meetings", icon: Video, on: "border-indigo-300 bg-indigo-50 text-indigo-800", count: layerCounts.meetings },
          ] as const).map(({ key, label, icon: Icon, on, count }) => (
            <button
              key={key}
              type="button"
              aria-pressed={layers[key]}
              onClick={() => toggleLayer(key)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition ${
                layers[key] ? on : "border-slate-200 bg-white text-slate-400 line-through"
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
              <span className="font-semibold tabular-nums">{key === "tasks" || !layerLoading ? count : "…"}</span>
            </button>
          ))}
          {layerData?.meetingsFailed && layers.meetings && (
            <span className="text-xs text-amber-600">Could not load Google Calendar (try signing in again)</span>
          )}
          <button
            type="button"
            onClick={() => openNewPlan(defaultPlanDate)}
            className="ml-auto inline-flex items-center gap-1 rounded-lg bg-teal-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-teal-700 print:hidden"
          >
            <Plus className="w-4 h-4" /> Add plan
          </button>
        </div>

        {/* สถานะ */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-slate-400 w-14">Status</span>
          {BOARD_CATEGORIES.map(({ key, label }) => {
            const active = activeCategories.has(key);
            return (
              <button
                key={key}
                type="button"
                onClick={() => setActiveCategories(toggle(activeCategories, key))}
                aria-pressed={active}
                className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-sm transition ${CATEGORY_STYLE[key].chip} ${
                  active ? "ring-2 ring-offset-1 ring-slate-400" : activeCategories.size > 0 ? "opacity-50" : ""
                }`}
              >
                <span className={`h-2 w-2 rounded-full ${CATEGORY_STYLE[key].dot}`} />
                {label}
                <span className="font-semibold tabular-nums">{countBoard.counts[key]}</span>
              </button>
            );
          })}
        </div>

        {/* ประเภทงาน */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-slate-400 w-14">Type</span>
          {[...TASK_TYPES, { key: NO_TYPE, code: "—", label: "Not set", chip: "bg-white text-slate-500 border-slate-200 border-dashed", dot: "bg-slate-300" }].map((t) => {
            const active = activeTypes.has(t.key);
            const count = typeCounts[t.key] || 0;
            if (count === 0 && !active) return null;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setActiveTypes(toggle(activeTypes, t.key))}
                aria-pressed={active}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition ${t.chip} ${
                  active ? "ring-2 ring-offset-1 ring-slate-400" : activeTypes.size > 0 ? "opacity-50" : ""
                }`}
                title={t.label}
              >
                <span className="font-bold">{t.code}</span>
                {t.label}
                <span className="font-semibold tabular-nums">{count}</span>
              </button>
            );
          })}
          {Object.keys(typeCounts).length === 0 && <span className="text-xs text-slate-400">— No tasks in this range —</span>}
        </div>
      </div>

      {view === "week" && (
        <WeekGrid
          board={board}
          today={today}
          isVisible={(i) => layers.tasks && isVisible(i)}
          extrasFor={extrasFor}
          onAddPlan={openNewPlan}
          onOpenPlan={openPlan}
        />
      )}
      {view === "month" && (
        <MonthGrid
          board={board}
          today={today}
          monthKey={monthKey}
          isVisible={(i) => layers.tasks && isVisible(i)}
          extrasFor={extrasFor}
          onOpenPlan={openPlan}
          onAddPlan={openNewPlan}
          onOpenWeek={(date) => setParams({ view: null, week: formatWeekKey(getIsoWeek(date)) })}
        />
      )}
      {view === "workload" && <WorkloadTable board={board} today={today} />}

      <PlanModal
        isOpen={!!planModal}
        onClose={() => setPlanModal(null)}
        onSaved={() => {
          setPlanModal(null);
          setReloadTick((t) => t + 1);
        }}
        selectedDate={planModal?.date ?? null}
        initialData={planModal?.initial ?? null}
        projects={projects}
        users={users.map((u) => ({ id: u.id, name_en: u.name_en ?? undefined, name_th: u.name_th ?? undefined, email: u.email ?? undefined }))}
        tasks={tasks.map((t) => ({ id: t.id, task_name: t.task_name, project_id: t.project_id, project_code: t.project_code ?? undefined }))}
      />
    </div>
  );
}

function TaskCard({ item }: { item: BoardItem }) {
  return (
    <Link
      href={`/projects/${encodeURIComponent(item.task.project_id)}`}
      className={`block rounded-md border border-slate-200 border-l-4 px-2 py-1.5 text-xs hover:shadow-sm hover:border-slate-300 transition ${CATEGORY_STYLE[item.category].card}`}
      title={`${item.task.project_name || ""}\n${item.task.task_name}`}
    >
      <div className="flex items-center gap-1">
        <TypeCode type={item.task.task_type} />
        <span className="font-semibold text-slate-700 truncate">{item.task.project_code || "—"}</span>
        <span className="ml-auto flex shrink-0 gap-1">
          {(item.kind === "start" || item.kind === "single") && (
            <span className="rounded bg-slate-800/80 px-1 text-[10px] text-white">Start</span>
          )}
          {item.kind === "due" && <span className="rounded bg-rose-600/90 px-1 text-[10px] text-white">Due</span>}
        </span>
      </div>
      <div className="mt-0.5 text-slate-800 line-clamp-2">{item.task.task_name}</div>
      {item.task.assignee_name && <div className="mt-0.5 truncate text-[11px] text-slate-500">{item.task.assignee_name}</div>}
    </Link>
  );
}

function WeekGrid({
  board,
  today,
  isVisible,
  extrasFor,
  onAddPlan,
  onOpenPlan,
}: {
  board: RangeBoard;
  today: string;
  isVisible: (i: BoardItem) => boolean;
  extrasFor: (date: string) => DayExtras;
  onAddPlan: (date: string) => void;
  onOpenPlan: (plan: RawPlan) => void;
}) {
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-7 print:grid-cols-7 print:gap-1">
      {board.days.map((day, i) => {
        const items = day.items.filter(isVisible);
        const extras = extrasFor(day.date);
        const total = items.length + extras.plans.length + extras.meetings.length;
        const isToday = day.date === today;
        return (
          <section
            key={day.date}
            className={`flex flex-col rounded-xl border bg-white shadow-sm print:shadow-none print:break-inside-avoid ${
              isToday ? "border-emerald-400 ring-1 ring-emerald-200" : "border-slate-200"
            } ${i >= 5 ? "bg-slate-50/70" : ""}`}
          >
            <header className={`flex items-baseline justify-between border-b px-3 py-2 ${isToday ? "border-emerald-200 bg-emerald-50/70" : "border-slate-100"}`}>
              <h2 className="text-sm font-semibold text-slate-800">
                {DAY_NAMES[i]} {dayLabel(day.date)}
                {isToday && <span className="ml-1.5 rounded bg-emerald-600 px-1.5 py-0.5 text-[10px] font-medium text-white">Today</span>}
              </h2>
              <span className="flex items-center gap-1">
                <span className="text-xs text-slate-400 tabular-nums">{total}</span>
                <button
                  type="button"
                  onClick={() => onAddPlan(day.date)}
                  className="rounded p-0.5 text-slate-400 hover:bg-teal-50 hover:text-teal-700 print:hidden"
                  title="Add a plan for this day"
                  aria-label={`Add plan ${dayLabel(day.date)}`}
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </span>
            </header>
            <ul className="flex-1 space-y-1.5 p-2">
              {total === 0 && <li className="py-4 text-center text-xs text-slate-300">—</li>}
              {extras.meetings.map((m) => (
                <li key={`m-${m.meeting.id}-${m.meeting.start}`}>
                  <MeetingCard item={m} />
                </li>
              ))}
              {extras.plans.map((pl) => (
                <li key={`p-${pl.plan.id}`}>
                  <PlanCard item={pl} onOpen={() => onOpenPlan(pl.plan)} />
                </li>
              ))}
              {items.map((item) => (
                <li key={item.task.id}>
                  <TaskCard item={item} />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

const MONTH_CELL_LIMIT = 3;

function MonthGrid({
  board,
  today,
  monthKey,
  isVisible,
  extrasFor,
  onOpenPlan,
  onAddPlan,
  onOpenWeek,
}: {
  board: RangeBoard;
  today: string;
  monthKey: string;
  isVisible: (i: BoardItem) => boolean;
  extrasFor: (date: string) => DayExtras;
  onOpenPlan: (plan: RawPlan) => void;
  onAddPlan: (date: string) => void;
  onOpenWeek: (date: string) => void;
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm print:shadow-none">
      <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50 text-center text-xs font-medium text-slate-500">
        {DAY_NAMES.map((d) => (
          <div key={d} className="py-2">{d}</div>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {board.days.map((day, i) => {
          const inMonth = day.date.startsWith(monthKey);
          const items = day.items.filter(isVisible);
          const extras = inMonth ? extrasFor(day.date) : NO_EXTRAS;
          const isToday = day.date === today;
          // ลำดับในช่อง: ประชุม → แผน → งาน (รวมกันไม่เกิน MONTH_CELL_LIMIT)
          const meetingsShown = extras.meetings.slice(0, MONTH_CELL_LIMIT);
          const plansShown = extras.plans.slice(0, MONTH_CELL_LIMIT - meetingsShown.length);
          const shown = items.slice(0, Math.max(0, MONTH_CELL_LIMIT - meetingsShown.length - plansShown.length));
          const total = items.length + extras.plans.length + extras.meetings.length;
          const more = total - shown.length - plansShown.length - meetingsShown.length;
          return (
            <div
              key={day.date}
              className={`min-h-[96px] sm:min-h-[120px] border-b border-r border-slate-100 p-1 sm:p-1.5 ${i % 7 === 6 ? "border-r-0" : ""} ${
                inMonth ? (i % 7 >= 5 ? "bg-slate-50/60" : "bg-white") : "bg-slate-50/80"
              }`}
            >
              <div className="group/cell mb-1 flex items-center justify-between">
                <span
                  className={`inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-xs ${
                    isToday ? "bg-emerald-600 font-semibold text-white" : inMonth ? "text-slate-700" : "text-slate-300"
                  }`}
                >
                  {Number(day.date.slice(8))}
                </span>
                <span className="flex items-center gap-0.5">
                  {inMonth && (
                    <button
                      type="button"
                      onClick={() => onAddPlan(day.date)}
                      className="rounded p-0.5 text-slate-300 opacity-0 hover:bg-teal-50 hover:text-teal-700 group-hover/cell:opacity-100 focus:opacity-100 print:hidden"
                      title="Add plan"
                      aria-label={`Add plan ${dayLabel(day.date)}`}
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                  )}
                  {total > 0 && <span className="text-[10px] text-slate-400 tabular-nums">{total}</span>}
                </span>
              </div>
              {inMonth && (
                <ul className="space-y-0.5">
                  {meetingsShown.map((m) => (
                    <li key={`m-${m.meeting.id}-${m.meeting.start}`}>
                      <MeetingCard item={m} compact />
                    </li>
                  ))}
                  {plansShown.map((pl) => (
                    <li key={`p-${pl.plan.id}`}>
                      <PlanCard item={pl} onOpen={() => onOpenPlan(pl.plan)} compact />
                    </li>
                  ))}
                  {shown.map((item) => (
                    <li key={item.task.id}>
                      <Link
                        href={`/projects/${encodeURIComponent(item.task.project_id)}`}
                        className={`flex items-center gap-1 rounded border-l-2 px-1 py-0.5 text-[11px] leading-tight hover:bg-slate-100 ${CATEGORY_STYLE[item.category].card}`}
                        title={`${item.task.project_code || ""} · ${item.task.task_name}${item.task.assignee_name ? `\n${item.task.assignee_name}` : ""}`}
                      >
                        <TypeCode type={item.task.task_type} />
                        <span className="truncate text-slate-700">{item.task.task_name}</span>
                      </Link>
                    </li>
                  ))}
                  {more > 0 && (
                    <li>
                      <button
                        type="button"
                        onClick={() => onOpenWeek(day.date)}
                        className="w-full rounded px-1 text-left text-[11px] font-medium text-emerald-700 hover:bg-emerald-50 print:hidden"
                      >
                        +{more} see whole week
                      </button>
                    </li>
                  )}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** สีความหนาแน่นของงานต่อวัน (0, 1, 2, 3, 4+) */
function loadClass(n: number) {
  if (n <= 0) return "bg-white text-slate-300";
  if (n === 1) return "bg-emerald-50 text-emerald-700";
  if (n === 2) return "bg-emerald-100 text-emerald-800";
  if (n === 3) return "bg-amber-100 text-amber-800";
  return "bg-rose-100 text-rose-800 font-semibold";
}

function WorkloadTable({ board, today }: { board: RangeBoard; today: string }) {
  const rows = buildWorkload(board);
  const busiest = rows.filter((r) => r.person !== UNASSIGNED && r.peak >= 4).map((r) => r.person);

  return (
    <div className="space-y-3">
      {busiest.length > 0 && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800 print:hidden">
          Has 4 or more tasks on the same day: <span className="font-semibold">{busiest.join(", ")}</span> — consider spreading the work or moving due dates
        </div>
      )}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm print:shadow-none">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
              <th className="sticky left-0 z-10 bg-slate-50 px-3 py-2 text-left font-medium">Assignee</th>
              {board.days.map((d, i) => (
                <th key={d.date} className={`px-1 py-2 text-center font-medium ${d.date === today ? "text-emerald-700" : ""}`}>
                  <div>{DAY_NAMES[i % 7]}</div>
                  <div className="text-[10px] font-normal">{dayLabel(d.date)}</div>
                </th>
              ))}
              <th className="px-3 py-2 text-right font-medium">Open</th>
              <th className="px-3 py-2 text-right font-medium">Overdue</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.length === 0 && (
              <tr>
                <td colSpan={board.days.length + 3} className="py-8 text-center text-slate-400">
                  No open tasks in this range
                </td>
              </tr>
            )}
            {rows.map((row) => (
              <tr key={row.person}>
                <td className={`sticky left-0 z-10 bg-white px-3 py-2 font-medium whitespace-nowrap ${row.person === UNASSIGNED ? "text-slate-400 italic" : "text-slate-800"}`}>
                  {row.person}
                </td>
                {row.perDay.map((n, i) => (
                  <td key={board.days[i].date} className="p-1 text-center">
                    <span className={`inline-flex h-8 w-full min-w-8 items-center justify-center rounded-md tabular-nums ${loadClass(n)}`}>
                      {n > 0 ? n : "·"}
                    </span>
                  </td>
                ))}
                <td className="px-3 py-2 text-right tabular-nums text-slate-700">{row.openTasks}</td>
                <td className={`px-3 py-2 text-right tabular-nums ${row.overdueTasks > 0 ? "font-semibold text-rose-600" : "text-slate-400"}`}>
                  {row.overdueTasks}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
        <span>Open tasks per day:</span>
        {[1, 2, 3, 4].map((n) => (
          <span key={n} className="inline-flex items-center gap-1">
            <span className={`inline-block h-4 w-6 rounded ${loadClass(n)}`} /> {n === 4 ? "4+" : n}
          </span>
        ))}
      </div>
    </div>
  );
}
