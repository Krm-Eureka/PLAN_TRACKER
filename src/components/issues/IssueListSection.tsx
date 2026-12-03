"use client";
import { AuditHistory } from "@/components/shared/AuditHistory";

import { formatDateTime } from "@/utils/date";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ISSUE_TYPES, issueTypeLabel } from "@/constants/issueTypes";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  AlertTriangle,
  FolderKanban,
  MessageSquare,
  Plus,
  Search,
  Globe,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { api as axios } from "@/lib/axios";
import { showToast } from "@/utils/toast";
import { useUrlFilters } from "@/hooks/useUrlFilters";
import { useDebouncedText } from "@/hooks/useDebouncedText";
import { SavedViewsMenu } from "@/components/shared/SavedViewsMenu";
import {
  ISSUE_STATUSES,
  MAX_ISSUE_DESCRIPTION_LENGTH,
  issueStatusOptions,
} from "@/constants/issues";
import { RequiredMark, RequiredHint } from "@/components/ui/RequiredMark";
import { hasBlank } from "@/utils/required";

export interface IssueItem {
  id: string;
  issue_code: string;
  project_id: string;
  project_code: string;
  project_name: string;
  reporter_name: string;
  description: string;
  status: string;
  source: string;
  created_at: string;
  resolved_at: string | null;
  severity?: string;
  issue_type?: string | null;
  estimated_delay_days?: number | null;
  task_id?: string | null;
  task_name?: string | null;
  activity_type?: string | null;
  resolution_note?: string | null;
  updated_at?: string;
  /** ผู้ใช้ปัจจุบันแก้โปรเจกต์ของ issue นี้ได้ (คำนวณฝั่ง server) */
  can_edit?: boolean;
  /** ผู้ใช้ปัจจุบันเป็นผู้แจ้ง */
  is_mine?: boolean;
}

type TaskOption = { id: string; task_name: string };

const fieldCls = "w-full h-9 rounded-md border border-slate-200 bg-white px-3 text-sm";

const SEVERITY_OPTIONS = [
  { value: "normal", label: "Normal" },
  { value: "impact", label: "Affects production" },
  { value: "stop", label: "Machine stopped (alerts supervisors now)" },
] as const;

const SEVERITY_BADGE: Record<string, { label: string; cls: string }> = {
  stop: { label: "Machine stopped", cls: "bg-red-600 text-white border-red-600" },
  impact: { label: "Affects production", cls: "bg-orange-50 text-orange-700 border-orange-200" },
};

export interface IssueProjectOption {
  id: string;
  project_code: string;
  project_name: string;
}


const ISSUE_FILTER_KEYS = ["status", "q"] as const;

const STATUS_BADGE_CLASS: Record<string, string> = {
  Open: "bg-rose-50 text-rose-700 border-rose-200",
  "In Progress": "bg-amber-50 text-amber-700 border-amber-200",
  Resolved: "bg-emerald-50 text-emerald-700 border-emerald-200",
  Closed: "bg-slate-100 text-slate-600 border-slate-200",
};

export function IssueListSection({
  initialIssues,
  projects,
  fixedProjectId,
  groupByProject = true,
  urlFilters = false,
}: {
  initialIssues: IssueItem[];
  projects: IssueProjectOption[];
  fixedProjectId?: string;
  groupByProject?: boolean;
  /** true = ตัวกรองอยู่ใน URL (?status= &q=) + เมนู Saved Views — ใช้เฉพาะหน้า Issue Log */
  urlFilters?: boolean;
}) {
  const router = useRouter();
  const [issues, setIssues] = useState<IssueItem[]>(initialIssues);
  // ตัวกรอง: หน้า Issue Log เก็บใน URL; ในหน้ารายละเอียดโปรเจกต์เก็บในหน้าเอง (ไม่ชนกับ URL ของหน้านั้น)
  const [localFilters, setLocalFilters] = useState<{ status: string; q: string }>({ status: "", q: "" });
  const [urlValues, setUrlValues] = useUrlFilters(ISSUE_FILTER_KEYS, { shallow: true });
  const filters = urlFilters ? urlValues : localFilters;
  const setFilters = useCallback(
    (next: Partial<{ status: string; q: string }>) =>
      urlFilters ? setUrlValues(next) : setLocalFilters((prev) => ({ ...prev, ...next })),
    [urlFilters, setUrlValues]
  );
  const statusFilter = (ISSUE_STATUSES as readonly string[]).includes(filters.status) ? filters.status : "ALL";
  const setStatusFilter = (st: string) => setFilters({ status: st === "ALL" ? "" : st });
  const commitSearch = useCallback((q: string) => setFilters({ q: q.trim() }), [setFilters]);
  const [search, setSearch] = useDebouncedText(filters.q, commitSearch, urlFilters ? 300 : 0);
  const [showForm, setShowForm] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState(fixedProjectId || "");
  const [description, setDescription] = useState("");
  const [severity, setSeverity] = useState<string>("normal");
  const [projectQuery, setProjectQuery] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [issueType, setIssueType] = useState("");
  const [delayDays, setDelayDays] = useState("");
  const [taskId, setTaskId] = useState("");
  const [projectTasks, setProjectTasks] = useState<TaskOption[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState({ issue_type: "", estimated_delay_days: "", resolution_note: "" });
  const [historyId, setHistoryId] = useState<string | null>(null);

  // Activity choices = tasks of the chosen project
  const formProjectId = fixedProjectId || selectedProjectId;
  useEffect(() => {
    let alive = true;
    if (!formProjectId || !showForm) return;
    axios
      .get("/api/tasks", { params: { project_id: formProjectId, limit: 1000 } })
      .then((res) => {
        if (!alive) return;
        const rows = (res.data?.data || []) as { id: string; task_name: string }[];
        setProjectTasks(rows.map((t) => ({ id: t.id, task_name: t.task_name })));
      })
      .catch(() => {
        if (alive) setProjectTasks([]);
      });
    return () => {
      alive = false;
    };
  }, [formProjectId, showForm]);

  const filteredIssues = useMemo(() => {
    const q = search.trim().toLowerCase();
    return issues.filter((item) => {
      if (statusFilter !== "ALL" && item.status !== statusFilter) return false;
      if (!q) return true;
      return (
        item.issue_code.toLowerCase().includes(q) ||
        item.project_code.toLowerCase().includes(q) ||
        item.project_name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.reporter_name.toLowerCase().includes(q)
      );
    });
  }, [issues, statusFilter, search]);

  const groupedProjects = useMemo(() => {
    const map = new Map<
      string,
      {
        project_id: string;
        project_code: string;
        project_name: string;
        items: IssueItem[];
      }
    >();

    for (const item of filteredIssues) {
      const existing = map.get(item.project_id);
      if (existing) {
        existing.items.push(item);
      } else {
        map.set(item.project_id, {
          project_id: item.project_id,
          project_code: item.project_code,
          project_name: item.project_name,
          items: [item],
        });
      }
    }

    return Array.from(map.values());
  }, [filteredIssues]);

  // ช่องบังคับ: โปรเจกต์ (ถ้ายังไม่ได้ล็อกไว้) + รายละเอียด
  const createMissing = hasBlank(fixedProjectId || selectedProjectId, description);

  const handleCreateIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetProjectId = fixedProjectId || selectedProjectId;
    if (!targetProjectId || !description.trim()) {
      showToast.error("Choose a project and describe the issue");
      return;
    }

    setSubmitting(true);
    try {
      const res = await axios.post("/api/issues", {
        project_id: targetProjectId,
        description: description.trim(),
        severity,
        issue_type: issueType || null,
        estimated_delay_days: delayDays === "" ? null : Number(delayDays),
        task_id: taskId || null,
      });
      if (res.data?.status === "success") {
        const created = res.data.data;
        setIssues((prev) => [
          {
            id: created.id,
            issue_code: created.issue_code,
            project_id: created.project_id,
            project_code: created.project_code,
            project_name: created.project_name,
            reporter_name: created.reporter_name,
            description: created.description,
            status: created.status,
            source: created.source,
            created_at:
              typeof created.created_at === "string"
                ? created.created_at
                : new Date().toISOString(),
            resolved_at: null,
            severity: created.severity || severity,
            issue_type: created.issue_type ?? null,
            estimated_delay_days: created.estimated_delay_days ?? null,
            task_id: created.task_id ?? null,
            task_name: projectTasks.find((t) => t.id === created.task_id)?.task_name ?? null,
            activity_type: created.activity_type ?? null,
            is_mine: true,
            // สิทธิ์แก้โปรเจกต์เดียวกับ issue อื่นของโปรเจกต์นี้ในรายการ (server คำนวณใหม่ตอน refresh)
            can_edit: prev.some((x) => x.project_id === created.project_id && x.can_edit),
          },
          ...prev,
        ]);
        setDescription("");
        setSeverity("normal");
        setIssueType("");
        setDelayDays("");
        setTaskId("");
        setShowForm(false);
        showToast.success(`Issue ${created.issue_code} saved`);
        router.refresh();
      }
    } catch (error: any) {
      showToast.error(
        error?.response?.data?.message || "Could not save the issue"
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (issueId: string, nextStatus: string) => {
    setUpdatingId(issueId);
    try {
      const res = await axios.patch(`/api/issues/${issueId}`, {
        status: nextStatus,
      });
      if (res.data?.status === "success") {
        setIssues((prev) =>
          prev.map((item) =>
            item.id === issueId
              ? {
                  ...item,
                  status: res.data.data.status,
                  resolved_at: res.data.data.resolved_at,
                }
              : item
          )
        );
        showToast.success(`Status updated to ${nextStatus}`);
        router.refresh();
      }
    } catch (error: any) {
      showToast.error(
        error?.response?.data?.message || "Could not update the status"
      );
    } finally {
      setUpdatingId(null);
    }
  };

  const startEdit = (item: IssueItem) => {
    setEditingId(item.id);
    setEditDraft({
      issue_type: item.issue_type || "",
      estimated_delay_days: item.estimated_delay_days == null ? "" : String(item.estimated_delay_days),
      resolution_note: item.resolution_note || "",
    });
  };

  const saveDetails = async (item: IssueItem) => {
    setUpdatingId(item.id);
    try {
      const res = await axios.patch(`/api/issues/${item.id}`, {
        issue_type: editDraft.issue_type || null,
        estimated_delay_days: editDraft.estimated_delay_days === "" ? null : Number(editDraft.estimated_delay_days),
        resolution_note: editDraft.resolution_note,
      });
      const d = res.data?.data;
      if (d) {
        setIssues((prev) =>
          prev.map((x) =>
            x.id === item.id
              ? { ...x, issue_type: d.issue_type, estimated_delay_days: d.estimated_delay_days, resolution_note: d.resolution_note, updated_at: d.updated_at }
              : x
          )
        );
      }
      setEditingId(null);
      showToast.success(`${item.issue_code} updated`);
    } catch (error: any) {
      showToast.error(error?.response?.data?.message || "Could not save");
    } finally {
      setUpdatingId(null);
    }
  };

  const renderIssueRow = (item: IssueItem) => (
    <div
      key={item.id}
      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3.5 hover:border-slate-300 transition-colors"
    >
      <div className="space-y-1 min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-mono font-semibold text-slate-700 bg-slate-100 px-2 py-0.5 rounded">
            {item.issue_code}
          </span>
          <span
            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${
              STATUS_BADGE_CLASS[item.status] || STATUS_BADGE_CLASS.Open
            }`}
          >
            {item.status}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-slate-50 border border-slate-200 px-2 py-0.5 text-[11px] text-slate-600">
            {item.source === "LINE" ? (
              <MessageSquare className="w-3 h-3 text-emerald-600" />
            ) : (
              <Globe className="w-3 h-3 text-sky-600" />
            )}
            {item.source}
          </span>
          {item.severity && SEVERITY_BADGE[item.severity] && (
            <span
              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${SEVERITY_BADGE[item.severity].cls}`}
            >
              {SEVERITY_BADGE[item.severity].label}
            </span>
          )}
        </div>
        <p className="text-sm text-slate-800 whitespace-pre-wrap break-words">
          {item.description}
        </p>
        <p className="text-xs text-slate-500">
          Reported by: {item.reporter_name} ·{" "}
          {formatDateTime(item.created_at)}
          {item.updated_at && item.updated_at !== item.created_at ? ` · updated ${formatDateTime(item.updated_at)}` : ""}
        </p>
        {(item.issue_type || item.estimated_delay_days != null || item.task_name) && (
          <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-600">
            {item.issue_type && <span>Type: <b className="font-medium">{issueTypeLabel(item.issue_type)}</b></span>}
            {item.estimated_delay_days != null && <span>Est. delay: <b className="font-medium">{item.estimated_delay_days} day(s)</b></span>}
            {item.task_name && (
              <span>
                Activity: <b className="font-medium">{item.task_name}</b>
                {item.activity_type ? ` (${item.activity_type})` : ""}
              </span>
            )}
          </p>
        )}
        {item.resolution_note && editingId !== item.id && (
          <p className="text-xs text-slate-600">Notes: {item.resolution_note}</p>
        )}
        {editingId === item.id ? (
          <div className="mt-2 grid gap-2 rounded-md border border-slate-200 bg-slate-50 p-2 sm:grid-cols-[1fr_120px]">
            <select
              aria-label="Issue type"
              value={editDraft.issue_type}
              onChange={(e) => setEditDraft((d) => ({ ...d, issue_type: e.target.value }))}
              className={fieldCls}
            >
              <option value="">Issue type — not set</option>
              {ISSUE_TYPES.map((t) => (
                <option key={t.key} value={t.key}>{t.label}</option>
              ))}
            </select>
            <input
              type="number"
              min={0}
              max={365}
              aria-label="Estimated delay (days)"
              placeholder="Delay (days)"
              value={editDraft.estimated_delay_days}
              onChange={(e) => setEditDraft((d) => ({ ...d, estimated_delay_days: e.target.value }))}
              className={fieldCls}
            />
            <textarea
              rows={2}
              aria-label="Notes"
              placeholder="Notes"
              value={editDraft.resolution_note}
              onChange={(e) => setEditDraft((d) => ({ ...d, resolution_note: e.target.value }))}
              className="rounded-md border border-slate-200 bg-white p-2 text-sm sm:col-span-2"
            />
            <div className="flex justify-end gap-2 sm:col-span-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setEditingId(null)}>Cancel</Button>
              <Button
                type="button"
                size="sm"
                disabled={updatingId === item.id}
                onClick={() => saveDetails(item)}
                className="bg-emerald-600 text-white hover:bg-emerald-700"
              >
                Save
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex gap-3">
            {(item.can_edit || item.is_mine) && (
              <button type="button" onClick={() => startEdit(item)} className="text-xs text-emerald-700 hover:underline">
                Edit details
              </button>
            )}
            <button
              type="button"
              onClick={() => setHistoryId(historyId === item.id ? null : item.id)}
              aria-expanded={historyId === item.id}
              className="text-xs text-slate-500 hover:underline"
            >
              {historyId === item.id ? "Hide history" : "History"}
            </button>
          </div>
        )}
        {historyId === item.id && <AuditHistory entityType="issue" entityId={item.id} className="mt-2" />}
      </div>

      <div className="shrink-0">
        {(() => {
          // ตัวเลือกตามสิทธิ์ (กติกาเดียวกับ server): ทีมโปรเจกต์เลือกได้ทุกสถานะ,
          // ผู้แจ้งยกเลิกเรื่องของตัวเองได้, คนอื่นเห็นสถานะอย่างเดียว
          const options = issueStatusOptions(item.status, { canEdit: !!item.can_edit, isMine: !!item.is_mine });
          if (options.length <= 1) {
            return (
              <span
                className={`inline-flex h-9 items-center rounded-md border px-2.5 text-xs font-medium ${STATUS_BADGE_CLASS[item.status] || "border-slate-200 text-slate-600"}`}
                title="Only the project team can change this status"
              >
                {item.status}
              </span>
            );
          }
          return (
            <select
              aria-label={`Status of ${item.issue_code}`}
              value={item.status}
              disabled={updatingId === item.id}
              onChange={(e) => {
                if (e.target.value === "Closed" && !item.can_edit && !window.confirm(`Cancel ${item.issue_code}? (reported by mistake)`)) return;
                handleStatusChange(item.id, e.target.value);
              }}
              className="h-9 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
            >
              {options.map((opt) => (
                <option key={opt} value={opt}>
                  {opt === "Closed" && !item.can_edit ? "Closed (cancel my report)" : opt}
                </option>
              ))}
            </select>
          );
        })()}
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {["ALL", ...ISSUE_STATUSES].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`rounded-full px-3 py-1 text-xs font-medium border transition-colors ${
                statusFilter === st
                  ? "bg-slate-900 text-white border-slate-900"
                  : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
              }`}
            >
              {st === "ALL" ? "All" : st}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative flex-1 sm:w-56">
            <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search code / issue / reporter…"
              className="w-full h-9 pl-8 pr-3 text-sm rounded-md border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
            />
          </div>
          {urlFilters && <SavedViewsMenu page="issues" applyDefault="when-empty" />}
          <Button
            type="button"
            size="sm"
            onClick={() => setShowForm((v) => !v)}
            className="bg-emerald-600 hover:bg-emerald-700 text-white shrink-0"
          >
            <Plus className="w-4 h-4 mr-1" />
            Report issue
          </Button>
        </div>
      </div>

      {showForm && (
        <Card className="border-emerald-200 bg-emerald-50/30">
          <CardContent className="pt-4">
            <form onSubmit={handleCreateIssue} className="space-y-3">
              {!fixedProjectId && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Project <RequiredMark />
                  </label>
                  {/* พิมพ์ค้นหาจากรหัส/ชื่อ (รองรับโปรเจกต์จำนวนมาก) */}
                  <input
                    list="issue-project-options"
                    value={projectQuery}
                    onChange={(e) => {
                      const v = e.target.value;
                      setProjectQuery(v);
                      const hit = projects.find(
                        (p) =>
                          `${p.project_code} · ${p.project_name}` === v ||
                          p.project_code.toLowerCase() === v.trim().toLowerCase()
                      );
                      setSelectedProjectId(hit ? hit.id : "");
                    }}
                    placeholder="Type a project code or name, e.g. 26LA004"
                    className="w-full h-9 rounded-md border border-slate-200 bg-white px-3 text-sm"
                  />
                  <datalist id="issue-project-options">
                    {projects.map((p) => (
                      <option key={p.id} value={`${p.project_code} · ${p.project_name}`} />
                    ))}
                  </datalist>
                  {projectQuery && !selectedProjectId && (
                    <p className="mt-1 text-[11px] text-amber-600">Choose a project from the list</p>
                  )}
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Severity
                </label>
                <select
                  value={severity}
                  onChange={(e) => setSeverity(e.target.value)}
                  className="w-full h-9 rounded-md border border-slate-200 bg-white px-3 text-sm"
                >
                  {SEVERITY_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Issue type</label>
                  <select value={issueType} onChange={(e) => setIssueType(e.target.value)} className={fieldCls}>
                    <option value="">— Not set —</option>
                    {ISSUE_TYPES.map((t) => (
                      <option key={t.key} value={t.key}>{t.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Estimated delay (days)</label>
                  <input
                    type="number"
                    min={0}
                    max={365}
                    value={delayDays}
                    onChange={(e) => setDelayDays(e.target.value)}
                    placeholder="0"
                    className={fieldCls}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Activity (task)</label>
                  <select
                    value={taskId}
                    onChange={(e) => setTaskId(e.target.value)}
                    disabled={!formProjectId}
                    className={fieldCls}
                  >
                    <option value="">{formProjectId ? "— Not linked —" : "Choose a project first"}</option>
                    {projectTasks.map((t) => (
                      <option key={t.id} value={t.id}>{t.task_name}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Issue details <RequiredMark /> (does not change Master Plan dates)
                </label>
                <textarea
                  rows={3}
                  maxLength={MAX_ISSUE_DESCRIPTION_LENGTH}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Describe the problem…"
                  className="w-full rounded-md border border-slate-200 bg-white p-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                />
                <div className="mt-1 text-right text-[11px] text-slate-400 tabular-nums">
                  {description.length}/{MAX_ISSUE_DESCRIPTION_LENGTH}
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <RequiredHint show={createMissing} className="mr-auto self-center" />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowForm(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={submitting || createMissing}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white"
                >
                  {submitting ? "Saving…" : "Save issue"}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {filteredIssues.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 bg-white py-12 text-center text-slate-400">
          <AlertTriangle className="w-8 h-8 mx-auto mb-2 opacity-40" />
          <p className="text-sm">No issues match the current filters</p>
        </div>
      ) : groupByProject ? (
        <div className="space-y-4">
          {groupedProjects.map((group) => {
            const openCount = group.items.filter(
              (i) => i.status === "Open" || i.status === "In Progress"
            ).length;
            return (
              <Card key={group.project_id}>
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center justify-between gap-2 text-base">
                    <Link
                      href={`/projects/${group.project_id}?tab=issues`}
                      className="flex items-center gap-2 text-slate-900 hover:text-emerald-700 transition-colors"
                    >
                      <FolderKanban className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>
                        {group.project_code} · {group.project_name}
                      </span>
                    </Link>
                    <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                      {openCount > 0
                        ? `${openCount} open / ${group.items.length} total`
                        : `${group.items.length} total`}
                    </span>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2.5">
                  {group.items.map(renderIssueRow)}
                </CardContent>
              </Card>
            );
          })}
        </div>
      ) : (
        <div className="space-y-2.5">{filteredIssues.map(renderIssueRow)}</div>
      )}
    </div>
  );
}
