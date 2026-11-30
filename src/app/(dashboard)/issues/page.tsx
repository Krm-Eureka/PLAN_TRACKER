import { redirect } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { getSessionContext, getProjectAccess } from "@/lib/permissions";
import { isCancelStatus } from "@/constants/status";
import {
  IssueListSection,
  type IssueItem,
  type IssueProjectOption,
} from "@/components/issues/IssueListSection";

export const dynamic = "force-dynamic";

export default async function IssuesPage() {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/auth/signin");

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
  const issuesRaw = await prisma.projectIssue.findMany({
    where: access.all
      ? {}
      : {
          OR: [
            { project_id: { in: [...access.ids] } },
            ...(ctx.id ? [{ reported_by_id: ctx.id }] : []),
          ],
        },
    include: {
      project: {
        select: { id: true, project_code: true, project_name: true },
      },
    },
    orderBy: { created_at: "desc" },
  });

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
          รายการปัญหาแยกตามโปรเจกต์ (รับแจ้งจาก LINE OA และเว็บ โดยไม่กระทบวันที่ใน Master Plan)
        </p>
      </div>

      <IssueListSection
        initialIssues={issues}
        projects={projectOptions}
        groupByProject
      />
    </div>
  );
}
