import { redirect } from "next/navigation";
import { getServerSession } from "next-auth/next";
import { PUBLIC_USER_SELECT } from "@/lib/publicUser";
import { authOptions } from "@/app/api/auth/[...nextauth]/route";
import { prisma } from "@/lib/prisma";
import { getSessionContext, filterProjectsByDepartment, getRolePermissions, projectDepartmentCodes, isActiveContext, canViewReports, myDepartmentScope } from "@/lib/permissions";
import { ReportDeptSelect } from "@/components/reports/ReportDeptSelect";
import Link from "next/link";
import { ExportDepartmentPDFButton } from "@/components/projects/ExportDepartmentPDFButton";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FileText, PieChart, Activity, CheckCircle2, AlertTriangle, AlertCircle, PauseCircle } from "lucide-react";
import { TaskStatusPieChart } from "@/components/reports/TaskStatusPieChart";
import { ProjectBarChart } from "@/components/reports/ProjectBarChart";
import { isTaskOverdue, getTaskReportCategory } from '@/utils/status';
import { isDoneStatus, isProgressStatus, isCancelStatus } from '@/constants/status';
import { listAllDepartments } from "@/lib/departmentService"
import { departmentScopeCodes, resolveDepartmentCodes, type DeptNode } from "@/lib/projectAccessCore"
import { STATUS_TOKENS, TASK_CHART_ORDER, taskStatusKey, type StatusKey } from "@/constants/statusTokens"

export const dynamic = 'force-dynamic';

/**
 * Department scope: projects the department owns (all their tasks) plus projects
 * where department members are assigned tasks (only those tasks).
 * Owner departments such as Project Control track everything; other departments
 * see their share through task assignments.
 */
function scopeForDept(codes: Set<string>, projects: any[], allTasks: any[], users: any[]) {
  const members = new Set(users.filter((u: any) => codes.has(String(u.department_id || "").toLowerCase())).map((u: any) => String(u.id)));
  const owned = new Set(projects.filter((p: any) => (p._deptCodes as string[]).some((c) => codes.has(c))).map((p: any) => String(p.id)));
  const visible = new Set(projects.map((p: any) => String(p.id)));
  const isMine = (t: any) => String(t.assignee_id || "").split(",").some((id: string) => members.has(id.trim()));
  const tasks = allTasks.filter((t: any) => t.project_id && visible.has(t.project_id) && (owned.has(t.project_id) || isMine(t)));
  const ids = new Set([...owned, ...tasks.map((t: any) => String(t.project_id))]);
  return { projects: projects.filter((p: any) => ids.has(String(p.id))), tasks };
}

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const ctx = await getSessionContext();
  // บัญชีที่ยังไม่ active (pending / ไม่มีในระบบ) ห้ามดึงข้อมูล — layout แสดง popup แต่ page ยังรันและส่งข้อมูลออกไปได้
  if (ctx && !isActiveContext(ctx)) redirect("/");
  const sp = await searchParams;

  if (!ctx?.email) {
    return (
      <div className="flex h-[50vh] items-center justify-center text-slate-500">
        Please sign in to view reports.
      </div>
    );
  }

  // สิทธิ์จากตาราง Role (ไม่เดาจากชื่อ role)
  const isManagerOrHigher = await canViewReports(ctx);

  if (!isManagerOrHigher) {
    return (
      <div className="p-8 max-w-4xl mx-auto">
        <Card className="border-slate-200 bg-red-50/50 shadow-sm">
          <CardContent className="flex flex-col items-center justify-center p-12 text-center">
            <AlertCircle className="w-12 h-12 text-red-500 mb-4" />
            <h2 className="text-xl font-bold text-slate-800 mb-2">Access Denied</h2>
            <p className="text-slate-600">The Reports dashboard is for roles that can see the whole organization or edit department projects.</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  let filteredProjects: any[] = [];
  let tasks: any[] = [];
  let rawUsers: any[] = [];
  let departments: any[] = [];
  let allTasks: any[] = [];
  let accessible: any[] = [];
  let deptTree: DeptNode[] = [];

  // Scope: own department by default; organization-wide viewers can pick a department or all
  const canSeeAll = (await getRolePermissions(ctx)).viewScope === "GLOBAL";
  let myDept = (ctx.department || "").toLowerCase();
  let selected = myDept;

  try {
    const [rawProjects, rawTasks, fetchedUsers, fetchedDepts, fetchedTree] = await Promise.all([
      prisma.project.findMany({
        orderBy: { created_at: 'desc' },
        include: { departments: { select: { department_id: true } } },
      }),
      prisma.task.findMany({
        select: {
          id: true, project_id: true, task_name: true, status: true, start_date: true, due_date: true,
          update_date: true, assignee_id: true, assignee_name: true, percent_complete: true,
          parent_task_id: true, custom_data: true, created_at: true, updated_at: true,
        },
      }),
      prisma.user.findMany({ select: PUBLIC_USER_SELECT }),
      listAllDepartments(),
      // ต้นไม้แผนก: นับหน่วยย่อยใต้แผนกด้วย (กติกาเดียวกับ myDepartmentScope)
      prisma.department.findMany({ select: { id: true, department_id: true, parent_department_id: true } }),
    ]);
    deptTree = fetchedTree;

    rawUsers = fetchedUsers;
    departments = fetchedDepts;

    if (!myDept) {
      const me = rawUsers.find(u => (u.email || '').toLowerCase() === ctx.email.toLowerCase());
      myDept = String(me?.department_id || '').toLowerCase();
    }
    // ?dept= รับได้ทั้งรหัสแผนกและ Department.id (uuid) → แปลงเป็นรหัสแผนกก่อน
    const wantedRaw = String(sp.dept || '').trim();
    const wanted = wantedRaw.toLowerCase() === 'all'
      ? 'all'
      : (resolveDepartmentCodes(wantedRaw, fetchedDepts).codes[0] || wantedRaw).toLowerCase();
    selected = canSeeAll && wanted ? wanted : myDept;

    // โปรเจกต์ระบบ "NONE" (งานที่ไม่ผูกโปรเจกต์) ไม่นับ — ตรงกับ Dashboard / Projects
    const formattedProjects = rawProjects.filter((proj: any) => proj.project_code !== 'NONE').map((proj: any) => ({
      ...proj,
      start_date: proj.start_date || "",
      end_date: proj.end_date || "",
      created_at: proj.created_at ? proj.created_at.toISOString() : "",
      updated_at: proj.updated_at ? proj.updated_at.toISOString() : "",
      _deptCodes: projectDepartmentCodes(proj, fetchedDepts as any[]).map((c: string) => c.toLowerCase()),
    }));

    accessible = await filterProjectsByDepartment(ctx, formattedProjects);
    allTasks = rawTasks.map((rawTask: any) => ({
      ...rawTask,
      start_date: rawTask.start_date || "",
      due_date: rawTask.due_date || "",
      created_at: rawTask.created_at ? rawTask.created_at.toISOString() : "",
      updated_at: rawTask.updated_at ? rawTask.updated_at.toISOString() : "",
    }));
    if (selected === 'all') {
      filteredProjects = accessible;
      const ids = new Set(accessible.map((p: any) => String(p.id)));
      tasks = allTasks.filter((t: any) => t.project_id && ids.has(t.project_id));
    } else {
      // แผนก + หน่วยย่อยใต้แผนก ทั้งแผนกของตัวเอง (myDepartmentScope) และแผนกที่เลือกดู → ตัวเลขตรงกันทุกมุมมอง
      const codes = selected === myDept ? await myDepartmentScope(ctx) : departmentScopeCodes(selected, deptTree);
      if (codes.size === 0 && selected) codes.add(selected);
      const scoped = scopeForDept(codes, accessible, allTasks, rawUsers);
      filteredProjects = scoped.projects;
      tasks = scoped.tasks;
    }
  } catch (err) {
    console.error("Failed to fetch data for report:", err);
  }

  const deptName = (code: string) =>
    departments.find(d => String(d.department_id).toLowerCase() === code || String(d.id).toLowerCase() === code)?.name || code;
  const scopeLabel = selected === 'all' ? 'all departments' : (deptName(selected) || 'your department');
  const myDeptName = selected === 'all' ? 'All' : deptName(selected);

  // Department comparison (organization-wide viewers): projects can belong to several departments
  const deptRows = canSeeAll
    ? departments
        .map(d => {
          const code = String(d.department_id).toLowerCase();
          const { projects: ps, tasks: ts } = scopeForDept(departmentScopeCodes(code, deptTree), accessible, allTasks, rawUsers);
          let open = 0, overdue = 0;
          for (const t of ts) {
            const cat = getTaskReportCategory(t as any);
            if (cat === 'OVERDUE') overdue++;
            if (cat === 'OVERDUE' || cat === 'IN_PROGRESS' || cat === 'TO_DO' || cat === 'HOLD') open++;
          }
          const active = ps.filter((p: any) => !isDoneStatus(p.status) && !isCancelStatus(p.status)).length;
          return { code, name: d.name || code, projects: ps.length, active, open, overdue };
        })
        .filter(r => r.projects > 0)
        .sort((a, b) => b.projects - a.projects)
    : [];

  const totalProjects = filteredProjects.length;
  const completedProjects = filteredProjects.filter(p => isDoneStatus(p.status)).length;
  const inProgressProjects = filteredProjects.filter(p => isProgressStatus(p.status)).length;

  // Tasks breakdown
  const totalTasks = tasks.length;
  let completedTasks = 0, inProgressTasks = 0, holdTasks = 0, overdueTasks = 0;

  // กราฟวงกลม: แต่ละงานอยู่ชิ้นเดียว (งานเลยกำหนดไม่ถูกนับซ้ำในชิ้นสถานะ) ผลรวมทุกชิ้น = จำนวนงานทั้งหมด
  const statusCounts: Partial<Record<StatusKey, number>> = {};

  tasks.forEach(t => {
    // 1. Calculate for Top Summary Cards
    const cat = getTaskReportCategory(t as any);
    if (cat === 'COMPLETED_ON_TIME' || cat === 'COMPLETED_LATE') completedTasks++;
    else if (cat === 'IN_PROGRESS') inProgressTasks++;
    else if (cat === 'HOLD') holdTasks++;
    else if (cat === 'OVERDUE') overdueTasks++;

    // 2. Calculate for Pie Chart
    const key = taskStatusKey(t.status, isTaskOverdue(t.status || '', t.due_date));
    statusCounts[key] = (statusCounts[key] ?? 0) + 1;
  });

  const pieData = TASK_CHART_ORDER
    .map((k) => ({ name: STATUS_TOKENS[k].label, value: statusCounts[k] ?? 0, color: STATUS_TOKENS[k].hex }))
    .filter(d => d.value > 0);

  const projectStats = filteredProjects.map(p => {
    const pTasks = tasks.filter(t => t.project_id === p.id);
    let pComp = 0, pCompLate = 0, pProg = 0, pOverdue = 0, pHold = 0, pTodo = 0;
    pTasks.forEach(t => {
      const cat = getTaskReportCategory(t as any);
      if (cat === 'COMPLETED_ON_TIME') pComp++;
      else if (cat === 'COMPLETED_LATE') pCompLate++;
      else if (cat === 'OVERDUE') pOverdue++;
      else if (cat === 'IN_PROGRESS') pProg++;
      else if (cat === 'HOLD') pHold++;
      else if (cat === 'TO_DO') pTodo++;
    });
    return { id: p.id, name: p.project_code || p.project_name || 'Unknown', completed: pComp, completedLate: pCompLate, inProgress: pProg, overdue: pOverdue, hold: pHold, todo: pTodo, total: pTasks.length };
  }).sort((a, b) => b.total - a.total).slice(0, 7);

  return (
    <div className="p-4 sm:p-6 max-w-[2000px] mx-auto space-y-6 animate-in fade-in duration-700">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <PieChart className="w-8 h-8 text-indigo-600" />
            Reports & Analytics
          </h1>
          <p className="text-slate-500 mt-1">
            {selected === 'all'
              ? 'Projects and tasks across all departments'
              : `Projects and tasks of ${scopeLabel}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canSeeAll && (
            <ReportDeptSelect
              value={selected || 'all'}
              options={deptRows.map(r => ({ code: r.code, name: r.name, count: r.projects }))}
            />
          )}
          <ExportDepartmentPDFButton
            projects={filteredProjects}
            users={rawUsers as any[]}
            tasks={tasks}
            department={myDeptName || 'All'}
            exporterName={ctx.name_en || ctx.email || 'Manager'}
          />
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {/* 1. Total Projects / Tasks */}
        <Card className="border-indigo-100 shadow-sm">
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-slate-500 mb-1">Total Projects / Tasks</p>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-2xl font-bold text-slate-900">{totalProjects}</span>
                  <span className="text-[11px] font-semibold text-slate-500">proj ({totalTasks} tasks)</span>
                </div>
              </div>
              <div className="p-2.5 bg-indigo-50 rounded-full text-indigo-600 hidden xl:block">
                <FileText className="w-5 h-5" />
              </div>
            </div>
          </CardContent>
        </Card>

        {/* 2. Completed Tasks */}
        <Card className="border-emerald-100 shadow-sm">
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-slate-500 mb-1">Completed Tasks</p>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-2xl font-bold text-emerald-600">{completedTasks}</span>
                  <span className="text-[11px] text-slate-400">/ {totalTasks} tasks ({completedProjects} proj)</span>
                </div>
              </div>
              <div className="p-2.5 bg-emerald-50 rounded-full text-emerald-600 hidden xl:block">
                <CheckCircle2 className="w-5 h-5" />
              </div>
            </div>
          </CardContent>
        </Card>

        {/* 3. In Progress Tasks */}
        <Card className="border-blue-100 shadow-sm">
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-slate-500 mb-1">In Progress Tasks</p>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-2xl font-bold text-blue-600">{inProgressTasks}</span>
                  <span className="text-[11px] text-slate-400">/ {totalTasks} tasks · incl. Review ({inProgressProjects} proj)</span>
                </div>
              </div>
              <div className="p-2.5 bg-blue-50 rounded-full text-blue-600 hidden xl:block">
                <Activity className="w-5 h-5" />
              </div>
            </div>
          </CardContent>
        </Card>

        {/* 4. On Hold Tasks */}
        <Card className="border-amber-100 shadow-sm">
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-amber-700 mb-1">On Hold Tasks</p>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-2xl font-bold text-amber-600">{holdTasks}</span>
                  <span className="text-[11px] text-amber-600/70">paused indefinitely</span>
                </div>
              </div>
              <div className="p-2.5 bg-amber-50 rounded-full text-amber-600 hidden xl:block">
                <PauseCircle className="w-5 h-5" />
              </div>
            </div>
          </CardContent>
        </Card>

        {/* 5. Overdue Tasks */}
        <Card className="border-rose-100 shadow-sm">
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-rose-700 mb-1">Overdue Tasks</p>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-2xl font-bold text-rose-600">{overdueTasks}</span>
                  <span className="text-[11px] text-rose-500">past due date</span>
                </div>
              </div>
              <div className="p-2.5 bg-rose-50 rounded-full text-rose-600 hidden xl:block">
                <AlertTriangle className="w-5 h-5" />
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="border-slate-200 shadow-sm col-span-1">
          <CardHeader>
            <CardTitle className="text-base sm:text-lg">Tasks Status Overview</CardTitle>
            <CardDescription>Breakdown of all {tasks.length} tasks in {scopeLabel}</CardDescription>
          </CardHeader>
          <CardContent className="h-[300px]">
            <TaskStatusPieChart data={pieData} />
          </CardContent>
        </Card>

        <Card className="border-slate-200 shadow-sm col-span-1 lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base sm:text-lg">Top Projects Workload</CardTitle>
            <CardDescription>Tasks completion vs overdue across top active projects</CardDescription>
          </CardHeader>
          <CardContent className="h-[300px]">
            <ProjectBarChart data={projectStats} />
          </CardContent>
        </Card>
      </div>

      {deptRows.length > 0 && (
        <Card className="border-slate-200 shadow-sm">
          <CardHeader>
            <CardTitle className="text-base sm:text-lg">Departments</CardTitle>
            <CardDescription>Projects owned by the department, plus projects where its members have tasks (only their tasks count there). A project can count in several departments.</CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-slate-500">
                <tr className="border-b border-slate-100">
                  <th className="py-2 pr-3 font-medium">Department</th>
                  <th className="py-2 pr-3 text-right font-medium">Projects</th>
                  <th className="py-2 pr-3 text-right font-medium">Active</th>
                  <th className="py-2 pr-3 text-right font-medium">Open tasks</th>
                  <th className="py-2 text-right font-medium">Overdue tasks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {deptRows.map(r => (
                  <tr key={r.code} className={r.code === selected ? 'bg-indigo-50/50' : ''}>
                    <td className="py-2 pr-3">
                      <Link href={`/reports?dept=${encodeURIComponent(r.code)}`} className="font-medium text-slate-800 hover:text-indigo-700 hover:underline">
                        {r.name}
                      </Link>
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">{r.projects}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{r.active}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{r.open}</td>
                    <td className={`py-2 text-right tabular-nums ${r.overdue ? 'font-semibold text-rose-600' : 'text-slate-400'}`}>{r.overdue}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
