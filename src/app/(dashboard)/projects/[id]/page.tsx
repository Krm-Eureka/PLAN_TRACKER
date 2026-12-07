import { redirect } from "next/navigation";
import { shortPersonName } from "@/utils/personName";
import { PUBLIC_USER_SELECT } from "@/lib/publicUser";
import { getServerSession } from "next-auth/next"
import { authOptions } from "@/app/api/auth/[...nextauth]/route"
import { prisma } from "@/lib/prisma"
import { getSessionContext, canViewProject, canEditProject, canManageTask, canManageTemplates, isActiveContext } from "@/lib/permissions"
import { SaveAsTemplateButton } from "@/components/templates/SaveAsTemplateButton"
import { AddTasksFromTemplateButton } from "@/components/templates/AddTasksFromTemplateButton"
import { ProjectBaselineControl } from "@/components/baseline/ProjectBaselineControl"
import { IssueListSection } from "@/components/issues/IssueListSection"
import { Lock } from "lucide-react"
import { FolderKanban, ArrowLeft, AlertCircle } from "lucide-react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { ProjectDetailsTabs } from "@/components/projects/ProjectDetailsTabs"
import type { IssueItem } from "@/components/issues/IssueListSection"
import { AddTaskButton } from "@/components/projects/AddTaskButton"
import { EditProjectButton } from "@/components/projects/EditProjectButton"
import { DeleteProjectButton } from "@/components/projects/DeleteProjectButton"
import { RescheduleProjectButton } from "@/components/projects/RescheduleProjectButton"
import { ExportGanttExcelButton } from "@/components/projects/ExportGanttExcelButton"
import { MoreActions } from "@/components/projects/MoreActions"
import { TimelineActions } from "@/components/projects/TimelineActions"

import { calculateProjectProgress } from "@/utils/status"
import { formatDateDDMMYYYY } from "@/utils/date"
import { listAssignableDepartments } from "@/lib/departmentService"
import { pageParam } from "@/lib/paging"

export const dynamic = 'force-dynamic';

export default async function ProjectDetailsPage({ 
  params,
  searchParams
}: { 
  params: Promise<{ id: string }>
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  const resolvedParams = await params;
  const ctx = await getSessionContext();
  const session = ctx;
  // บัญชีที่ยังไม่ active (pending / ไม่มีในระบบ) ห้ามดึงข้อมูล — layout แสดง popup แต่ page ยังรันและส่งข้อมูลออกไปได้
  if (ctx && !isActiveContext(ctx)) redirect("/");
  const projectId = decodeURIComponent(resolvedParams.id);
  // ปุ่ม "Save as template" เห็นเฉพาะผู้จัดการเทมเพลต (แอดมิน / role ที่เปิดสวิตช์)
  const canManageTemplatesHere = await canManageTemplates(ctx);
  // ปุ่ม "Add tasks from template" — เฉพาะผู้แก้โปรเจกต์นี้ได้
  let canEditHere = false;

  const sp = await searchParams;
  // หน้าไม่ถูกต้อง (0, ติดลบ, ตัวอักษร) → หน้า 1
  const page = pageParam(sp.page);
  const initialTab = sp.tab === "issues" ? "issues" : "tasks";
  const limit = 100; // Limit tasks to 100 per page to keep Gantt Chart performant

  let project: any = null;
  let allTasks: any[] = [];
  let projectIssues: IssueItem[] = [];
  let users: any[] = [];
  let departments: { id: string, name: string }[] = [];
  let errorMsg = null;
  // false = ผู้ใช้อยู่นอกโปรเจกต์: เห็นเฉพาะข้อมูลสรุป + แจ้งปัญหา + issue ที่ตัวเองแจ้ง
  let fullAccess = true;
  let summary: { managers: string[]; departments: string[] } = { managers: [], departments: [] };

  try {
    if (!ctx) throw new Error("Unauthorized");

    const fetchedProject = await prisma.project.findFirst({
      where: {
        OR: [
          { id: projectId },
          { project_code: projectId }
        ]
      },
      include: { managers: { select: { user_id: true } } }
    });

    if (fetchedProject) {
      fullAccess = await canViewProject(ctx, fetchedProject.id);
    }

    if (fetchedProject && !fullAccess) {
      const [mgrs, depts, myIssues] = await Promise.all([
        prisma.projectManager.findMany({
          where: { project_id: fetchedProject.id },
          select: { user: { select: { name_th: true, name_en: true } } },
        }),
        prisma.projectDepartment.findMany({
          where: { project_id: fetchedProject.id },
          select: { department: { select: { name: true } } },
        }),
        prisma.projectIssue.findMany({
          where: { project_id: fetchedProject.id, reported_by_id: ctx.id || "__none__" },
          orderBy: { created_at: "desc" },
          include: { task: { select: { task_name: true } } },
        }),
      ]);
      summary = {
        managers: mgrs.map((m) => shortPersonName(m.user)),
        departments: depts.map((d) => d.department.name),
      };
      project = {
        id: fetchedProject.id,
        project_code: fetchedProject.project_code,
        project_name: fetchedProject.project_name,
        client_name: fetchedProject.client_name,
        status: fetchedProject.status,
        start_date: fetchedProject.start_date || "",
        end_date: fetchedProject.end_date || "",
      };
      projectIssues = myIssues.map((issue) => ({
        id: issue.id,
        issue_code: issue.issue_code,
        project_id: issue.project_id,
        project_code: fetchedProject.project_code,
        project_name: fetchedProject.project_name,
        reporter_name: issue.reporter_name,
        description: issue.description,
        status: issue.status,
        source: issue.source,
        created_at: issue.created_at.toISOString(),
        resolved_at: issue.resolved_at ? issue.resolved_at.toISOString() : null,
        severity: issue.severity,
        issue_type: issue.issue_type,
        estimated_delay_days: issue.estimated_delay_days,
        task_id: issue.task_id,
        task_name: issue.task?.task_name ?? null,
        activity_type: issue.activity_type,
        resolution_note: issue.resolution_note,
        updated_at: issue.updated_at.toISOString(),
        // มุมมองสรุป (โปรเจกต์แผนกอื่น): เห็นเฉพาะเรื่องที่ตัวเองแจ้ง → ยกเลิกได้อย่างเดียว
        can_edit: false,
        is_mine: true,
      }));
    }

    if (fetchedProject && fullAccess) {
      const canEditThisProject = await canEditProject(ctx, fetchedProject);
      canEditHere = canEditThisProject;
      const [fetchedTasks, fetchedIssues, fetchedUsers, fetchedDepartments] = await Promise.all([
        prisma.task.findMany({
          where: { project_id: fetchedProject.id },
          orderBy: { created_at: 'asc' }
        }),
        prisma.projectIssue
          .findMany({
            where: { project_id: fetchedProject.id },
            orderBy: { created_at: 'desc' },
            include: { task: { select: { task_name: true } } },
          })
          .catch(() => []),
        prisma.user.findMany({ select: PUBLIC_USER_SELECT }),
        listAssignableDepartments()
      ]);

      projectIssues = fetchedIssues.map((issue) => ({
        id: issue.id,
        issue_code: issue.issue_code,
        project_id: issue.project_id,
        project_code: fetchedProject.project_code,
        project_name: fetchedProject.project_name,
        reporter_name: issue.reporter_name,
        description: issue.description,
        status: issue.status,
        source: issue.source,
        created_at: issue.created_at.toISOString(),
        resolved_at: issue.resolved_at ? issue.resolved_at.toISOString() : null,
        severity: issue.severity,
        issue_type: issue.issue_type,
        estimated_delay_days: issue.estimated_delay_days,
        task_id: issue.task_id,
        task_name: issue.task?.task_name ?? null,
        activity_type: issue.activity_type,
        resolution_note: issue.resolution_note,
        updated_at: issue.updated_at.toISOString(),
        can_edit: canEditThisProject,
        is_mine: Boolean(ctx.id) && issue.reported_by_id === ctx.id,
      }));

      // Sort by task_order manually since it's a string, or rely on created_at
      fetchedTasks.sort((a: any, b: any) => {
        const orderA = a.task_order || '';
        const orderB = b.task_order || '';
        if (!orderA && !orderB) return 0;
        if (!orderA) return 1;
        if (!orderB) return -1;
        return orderA.localeCompare(orderB, undefined, { numeric: true, sensitivity: 'base' });
      });

      project = {
        ...fetchedProject,
        start_date: fetchedProject.start_date || "",
        end_date: fetchedProject.end_date || "",
        created_at: fetchedProject.created_at ? fetchedProject.created_at.toISOString() : "",
        updated_at: fetchedProject.updated_at ? fetchedProject.updated_at.toISOString() : "",
        baseline_set_at: fetchedProject.baseline_set_at ? fetchedProject.baseline_set_at.toISOString() : null,
        project_email_update: fetchedProject.project_email_update || ""
      };

      // สิทธิ์ต่อ task (กติกาเดียวกับ server): ฟอร์มแก้งานล็อกช่องที่แก้ไม่ได้ / ปุ่มลบแสดงเฉพาะคนที่ลบได้
      allTasks = await Promise.all(
        fetchedTasks.map(async (task: any) => ({
          ...task,
          start_date: task.start_date || "",
          due_date: task.due_date || "",
          created_at: task.created_at ? task.created_at.toISOString() : "",
          updated_at: task.updated_at ? task.updated_at.toISOString() : "",
          can_manage: await canManageTask(ctx, task, fetchedProject),
          can_delete: canEditThisProject,
        }))
      );

      users = fetchedUsers;
      departments = fetchedDepartments;
    }
  } catch (error: unknown) {
    const err = error as Error;
    console.error("Failed to fetch project details:", err);
    errorMsg = err.message;
  }

  const projectTasks = allTasks;

  // Calculate overall project progress before pagination
  let projectProgress = 0;
  if (projectTasks && projectTasks.length > 0) {
    projectProgress = calculateProjectProgress(projectTasks);
  }

  // Paginate tasks
  const totalTasks = projectTasks.length;
  const totalPages = Math.ceil(totalTasks / limit);
  const offset = (page - 1) * limit;
  const paginatedTasks = projectTasks.slice(offset, offset + limit);

  if (!project) {
    return (
      <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-700">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
          <div>
            <div className="flex items-center gap-2 mb-2">
              <Link href="/projects">
                <Button variant="ghost" size="sm" className="h-8 gap-1 text-slate-500 hover:text-slate-900">
                  <ArrowLeft className="w-4 h-4" />
                  Back to Projects
                </Button>
              </Link>
            </div>
            <h1 className="text-3xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
              <FolderKanban className="w-8 h-8 text-emerald-600" />
              Project Not Found
            </h1>
            <p className="text-slate-500 mt-1">The project with ID '{projectId}' could not be found.</p>
          </div>
        </div>
      </div>
    );
  }

  if (!fullAccess) {
    const projectOption = {
      id: String(project.id),
      project_code: String(project.project_code || ""),
      project_name: String(project.project_name || ""),
    };
    return (
      <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-700">
        <div>
          <Link href="/projects">
            <Button variant="ghost" size="sm" className="h-8 gap-1 text-slate-500 hover:text-slate-900 mb-2">
              <ArrowLeft className="w-4 h-4" />
              Back to Projects
            </Button>
          </Link>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 flex items-start gap-2">
            <FolderKanban className="w-6 h-6 text-emerald-600 shrink-0 mt-0.5" />
            <span className="min-w-0 break-words">{project.project_name}</span>
          </h1>
          <dl className="mt-3 grid grid-cols-[120px_1fr] gap-y-1.5 text-sm max-w-xl">
            <dt className="text-slate-500">Code</dt><dd className="font-mono text-slate-800">{project.project_code}</dd>
            <dt className="text-slate-500">Customer</dt><dd className="text-slate-800">{project.client_name || "-"}</dd>
            <dt className="text-slate-500">Status</dt><dd className="text-slate-800">{project.status}</dd>
            <dt className="text-slate-500">Departments</dt><dd className="text-slate-800">{summary.departments.join(", ") || "-"}</dd>
            <dt className="text-slate-500">Responsible</dt><dd className="text-slate-800">{summary.managers.join(", ") || "-"}</dd>
          </dl>
          <p className="mt-4 flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-500 max-w-xl">
            <Lock className="w-3.5 h-3.5 shrink-0" />
            You are not on this project, so you see a summary only. You can report issues and see the ones you reported.
          </p>
        </div>
        <IssueListSection
          initialIssues={projectIssues}
          projects={[projectOption]}
          fixedProjectId={projectOption.id}
          groupByProject={false}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-700">
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-3">
        <div className="min-w-0 w-full lg:w-auto">
          <div className="flex items-center gap-2 mb-2">
            <Link href="/projects">
              <Button variant="ghost" size="sm" className="h-8 gap-1 text-slate-500 hover:text-slate-900">
                <ArrowLeft className="w-4 h-4" />
                Back to Projects
              </Button>
            </Link>
          </div>
          <h1 className="text-xl sm:text-2xl lg:text-3xl font-bold tracking-tight text-slate-900 flex items-start sm:items-center gap-2">
            <FolderKanban className="w-6 h-6 lg:w-8 lg:h-8 text-emerald-600 shrink-0 mt-0.5 sm:mt-0" />
            <span className="min-w-0 break-words">{project?.project_name || projectId}</span>
            <span className="shrink-0 text-base lg:text-xl font-bold px-2.5 py-0.5 lg:px-3 lg:py-1 rounded-full bg-emerald-100 text-emerald-700 border border-emerald-200 shadow-sm">
              {projectProgress}%
            </span>
          </h1>
          <p className="text-slate-500 mt-1 text-sm">
            {[
              project?.project_code,
              project?.client_name,
              project?.start_date && project?.end_date
                ? `${formatDateDDMMYYYY(project.start_date as string)} – ${formatDateDDMMYYYY(project.end_date as string)}`
                : null,
            ].filter(Boolean).join(" · ") || "Project timeline and tasks schedule"}
          </p>
          <div className="mt-2">
            <ProjectBaselineControl project={project} canEdit={canEditHere} />
          </div>
        </div>
        <div className="flex gap-2 flex-wrap items-center">
          {/* ปุ่มหลักที่ใช้บ่อย; ที่เหลืออยู่ในเมนู "เพิ่มเติม" */}
          <EditProjectButton users={users} departments={departments} project={project} />
          <MoreActions>
            <RescheduleProjectButton project={project} />
            <div data-keep-open>
              <ExportGanttExcelButton project={project} tasks={allTasks} />
            </div>
            <TimelineActions project={project} tasks={allTasks} className="flex flex-col items-stretch gap-1.5" />
            {canEditHere && <AddTasksFromTemplateButton project={project} />}
            {canManageTemplatesHere && <SaveAsTemplateButton project={project} tasks={allTasks} />}
            <div className="border-t border-slate-100 pt-1.5">
              <DeleteProjectButton project={project} />
            </div>
          </MoreActions>
          <AddTaskButton 
            users={users} 
            projectId={(project.id as string) || projectId} 
            projectDepartment={project.department as string}
            tasks={paginatedTasks}
          />
        </div>
      </div>

      {errorMsg ? (
        <div className="bg-red-50 text-red-600 p-4 rounded-xl border border-red-100 flex items-start gap-3 shadow-sm">
          <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
          <div>
            <h3 className="font-semibold">Failed to load project details</h3>
            <p className="text-sm mt-1">{errorMsg}</p>
          </div>
        </div>
      ) : (
        <ProjectDetailsTabs
          initialTab={initialTab}
          paginatedTasks={paginatedTasks}
          project={project}
          users={users}
          page={page}
          totalPages={totalPages}
          offset={offset}
          limit={limit}
          totalTasks={totalTasks}
          initialIssues={projectIssues}
          projectOption={{
            id: String(project.id),
            project_code: String(project.project_code || ""),
            project_name: String(project.project_name || ""),
          }}
        />
      )}
    </div>
  )
}
