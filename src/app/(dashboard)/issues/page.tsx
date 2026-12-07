import { redirect } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { Pagination } from "@/components/ui/Pagination";
import { getSessionContext, getProjectAccess, canEditProject, isActiveContext } from "@/lib/permissions";
import { isCancelStatus } from "@/constants/status";
import {
  IssueListSection,
  type IssueItem,
  type IssueProjectOption,
} from "@/components/issues/IssueListSection";

export const dynamic = "force-dynamic";

const ISSUES_PER_PAGE = 100;

export default async function IssuesPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/auth/signin");
  // บัญชีที่ยังไม่ active (pending / ไม่มีในระบบ) ห้ามดึงข้อมูล — layout แสดง popup แต่ page ยังรันและส่งข้อมูลออกไปได้
  if (!isActiveContext(ctx)) redirect("/");
  const sp = await searchParams;
  const page = Math.max(1, Number.parseInt(String(sp.page || "1"), 10) || 1);

  const allProjects = await prisma.project.findMany({
    select: {
      id: true,
      project_code: true,
      project_name: true,
      manager_id: true,
      department: true,
      status: true,
    },
    orderBy: { project_code: "asc" },
  });

  // เห็น issue ของโปรเจกต์ที่เข้าถึงได้ + issue ที่ตัวเองแจ้ง (รวมโปรเจกต์แผนกอื่น)
  const access = await getProjectAccess(ctx);
  const issueWhere = access.all
    ? {}
    : {
        OR: [
          { project_id: { in: [...access.ids] } },
          ...(ctx.id ? [{ reported_by_id: ctx.id }] : []),
        ],
      };
  const issueTotal = await prisma.projectIssue.count({ where: issueWhere });
  const totalPages = Math.max(1, Math.ceil(issueTotal / ISSUES_PER_PAGE));
  const issuesRaw = await prisma.projectIssue.findMany({
    where: issueWhere,
    skip: (page - 1) * ISSUES_PER_PAGE,
    take: ISSUES_PER_PAGE,
    include: {
      project: {
        select: { id: true, project_code: true, project_name: true },
      },
      task: { select: { task_name: true } },
    },
    orderBy: [{ created_at: "desc" }, { id: "desc" }],
  });

  // สิทธิ์ต่อโปรเจกต์ (ใช้แสดงตัวเลือกสถานะให้ตรงกับที่ server อนุญาต)
  const editable = new Map<string, boolean>();
  for (const pid of new Set(issuesRaw.map((i) => i.project_id))) {
    editable.set(pid, await canEditProject(ctx, { id: pid }));
  }

  const issues: IssueItem[] = issuesRaw.map((i) => ({
    id: i.id,
    issue_code: i.issue_code,
    project_id: i.project_id,
    project_code: i.project.project_code,
    project_name: i.project.project_name,
    reporter_name: i.reporter_name,
    description: i.description,
    status: i.status,
    source: i.source,
    created_at: i.created_at.toISOString(),
    resolved_at: i.resolved_at ? i.resolved_at.toISOString() : null,
    severity: i.severity,
    issue_type: i.issue_type,
    estimated_delay_days: i.estimated_delay_days,
    task_id: i.task_id,
    task_name: i.task?.task_name ?? null,
    activity_type: i.activity_type,
    resolution_note: i.resolution_note,
    updated_at: i.updated_at.toISOString(),
    can_edit: editable.get(i.project_id) ?? false,
    is_mine: Boolean(ctx.id) && i.reported_by_id === ctx.id,
  }));

  // แจ้งปัญหาได้ทุกโปรเจกต์ (ข้ามแผนก) ยกเว้นที่ยกเลิกแล้ว
  const reportable = allProjects.filter(
    (p) => p.project_code && p.project_code !== "NONE" && !isCancelStatus(p.status)
  );
  const projectOptions: IssueProjectOption[] = reportable.map((p) => ({
    id: String(p.id),
    project_code: String(p.project_code || ""),
    project_name: String(p.project_name || ""),
  }));

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-700">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
          <AlertTriangle className="w-7 h-7 text-emerald-600" />
          Issue Log
        </h1>
        <p className="text-slate-500 text-sm">
          Problems reported on projects from LINE OA and the web — track them until resolved (Master Plan dates are not changed)
        </p>
      </div>

      <IssueListSection
        initialIssues={issues}
        projects={projectOptions}
        groupByProject
        urlFilters
      />
      {totalPages > 1 && (
        <>
          <p className="text-center text-xs text-slate-500">
            {issueTotal} issues · {ISSUES_PER_PAGE} per page (newest first)
          </p>
          <Pagination currentPage={page} totalPages={totalPages} />
        </>
      )}
    </div>
  );
}
