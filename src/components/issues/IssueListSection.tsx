"use client";

import { formatDateTime } from "@/utils/date";
import { useMemo, useState } from "react";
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
import {
  ISSUE_STATUSES,
  MAX_ISSUE_DESCRIPTION_LENGTH,
} from "@/constants/issues";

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
}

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

const ISSUE_STATUS_OPTIONS = ISSUE_STATUSES;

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
}: {
  initialIssues: IssueItem[];
  projects: IssueProjectOption[];
  fixedProjectId?: string;
  groupByProject?: boolean;
}) {
  const router = useRouter();
  const [issues, setIssues] = useState<IssueItem[]>(initialIssues);
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [search, setSearch] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState(fixedProjectId || "");
  const [description, setDescription] = useState("");
  const [severity, setSeverity] = useState<string>("normal");
  const [projectQuery, setProjectQuery] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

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
          },
          ...prev,
        ]);
        setDescription("");
        setSeverity("normal");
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
        </p>
      </div>

      <div className="shrink-0">
        <select
          aria-label={`Status of ${item.issue_code}`}
          value={item.status}
          disabled={updatingId === item.id}
          onChange={(e) => handleStatusChange(item.id, e.target.value)}
          className="h-9 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
        >
          {ISSUE_STATUS_OPTIONS.map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {["ALL", ...ISSUE_STATUS_OPTIONS].map((st) => (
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
                    Project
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
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Issue details (does not change Master Plan dates)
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
                  disabled={submitting || !description.trim()}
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
