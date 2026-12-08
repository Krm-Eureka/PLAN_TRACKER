import { shortPersonName } from "@/utils/personName";
import { lockedProjectSummary } from "@/lib/projectSummary";
import { PUBLIC_USER_SELECT } from "@/lib/publicUser";
import { getServerSession } from "next-auth/next"
import { authOptions } from "@/app/api/auth/[...nextauth]/route"
import { prisma } from "@/lib/prisma"
import { getSessionContext, getProjectAccess, getRolePermissions, projectDepartmentCodes, projectManagerIds, isActiveContext } from "@/lib/permissions"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { isProjectOverdue } from '@/utils/status';
import { isBehindBaseline } from '@/utils/baseline';
import { BASELINE_FILTER_BEHIND, BASELINE_FILTER_PARAM } from '@/constants/baseline';
import { Badge } from "@/components/ui/badge"
import { FolderKanban, Calendar, Clock, AlertCircle, Lock } from "lucide-react"

import Link from "next/link"
import { AddProjectButton } from "@/components/projects/AddProjectButton"
import { EditProjectButton } from "@/components/projects/EditProjectButton"
import { DeleteProjectButton } from "@/components/projects/DeleteProjectButton"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { formatDateDDMMYYYY, parseSafeDate } from "@/utils/date"
import { Pagination } from "@/components/ui/Pagination"
import { ProjectListTable } from "@/components/projects/ProjectListTable"
import { LayoutGrid, List, Search } from "lucide-react"
import { isDoneStatus, isCancelStatus, isHoldStatus } from "@/constants/status"
import { listAssignableDepartments } from "@/lib/departmentService"
import { redirect } from "next/navigation"
import { defaultSavedView } from "@/lib/savedViewService"
import { savedViewHref, shouldApplyDefault } from "@/utils/savedViews"
import { SAVED_VIEW_PARAM } from "@/constants/savedViews"
import { SavedViewsMenu } from "@/components/shared/SavedViewsMenu"
import { pageParam } from "@/lib/paging"

export const dynamic = 'force-dynamic';

export default async function ProjectsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  const ctx = await getSessionContext();
  // บัญชีที่ยังไม่ active (pending / ไม่มีในระบบ) ห้ามดึงข้อมูล — layout แสดง popup แต่ page ยังรันและส่งข้อมูลออกไปได้
  if (ctx && !isActiveContext(ctx)) redirect("/");

  const params = await searchParams;

  // เปิดหน้าโดยไม่มีตัวกรอง → ไป view เริ่มต้นของผู้ใช้ (ถ้าตั้งไว้)
  if (ctx && !params.page && shouldApplyDefault("projects", params)) {
    const def = await defaultSavedView(ctx, "projects");
    if (def) redirect(savedViewHref("projects", def));
  }
  const savedView = typeof params[SAVED_VIEW_PARAM] === "string" ? (params[SAVED_VIEW_PARAM] as string) : undefined;
  // หน้าไม่ถูกต้อง (0, ติดลบ, ตัวอักษร) → หน้า 1 (เดิมได้ NaN/offset ติดลบ แล้ว Prisma error)
  const page = pageParam(params.page);
  const search = (params.search as string || "").toLowerCase();
  const filterDept = params.dept_filter as string | undefined;
  // mine = โปรเจกต์ที่เกี่ยวข้อง/แผนกของฉัน, all = รายชื่อทุกแผนก (แผนกอื่นดูได้แค่ข้อมูลสรุป)
  const scope = params.scope === "all" ? "all" : "mine";
  // list = ตารางกระชับ (ค่าเริ่มต้น รองรับโปรเจกต์จำนวนมาก), cards = การ์ดแบบเดิม
  const view = params.view === "cards" ? "cards" : "list";
  const statusFilter = (params.status as string) || "";
  // เฟส 5: เฉพาะโปรเจกต์ที่วันจบปัจจุบันเลยวันจบ baseline
  const behindBaseline = params[BASELINE_FILTER_PARAM] === BASELINE_FILTER_BEHIND;
  const sort = (params.sort as string) || "code";
  const limit = view === "list" ? 100 : 30;
  let total = 0;

  let paginatedProjects: any[] = [];
  let users: any[] = [];
  let departments: any[] = [];
  let errorMsg = null;
  let totalPages = 1;

  try {
    if (!ctx) throw new Error("Unauthorized");

    // ขั้นที่ 1: ดึง "ดัชนี" แบบเบา (เฉพาะฟิลด์ที่ใช้กรอง/เรียง) — ค้นหาและสิทธิ์กรองในฐานข้อมูล
    const access = await getProjectAccess(ctx);
    const like = { contains: search, mode: "insensitive" as const };
    const indexWhere = {
      AND: [
        { NOT: { project_code: "NONE" } },
        scope === "all" || access.all ? {} : { id: { in: [...access.ids] } },
        search ? { OR: [{ project_name: like }, { project_code: like }, { client_name: like }] } : {},
      ],
    };
    const [index, fetchedUsers, fetchedDepts] = await Promise.all([
      prisma.project.findMany({
        where: indexWhere,
        select: {
          id: true,
          project_code: true,
          project_name: true,
          status: true,
          end_date: true,
          updated_at: true,
          baseline_version: true,
          baseline_end_date: true,
          department: true,
          departments: { select: { department_id: true } },
        },
      }),
      prisma.user.findMany({ select: PUBLIC_USER_SELECT }),
      listAssignableDepartments(),
    ]);

    users = fetchedUsers;
    departments = fetchedDepts;

    const canSee = (id: string) => access.all || access.ids.has(id);
    let rows = index.map((p) => ({
      id: p.id,
      code: p.project_code || "",
      name: p.project_name || "",
      // สถานะจริงเสมอ + ธงเลยกำหนดแยก (เดิมแทนสถานะด้วย "OVER DUE" → ไม่เห็นสถานะจริง)
      status: String(p.status || ""),
      overdue: isProjectOverdue(p.status, p.end_date),
      end: p.end_date || "",
      behind: isBehindBaseline(p),
      updated: p.updated_at ? p.updated_at.toISOString() : "",
      depts: projectDepartmentCodes(p as any, fetchedDepts as any[]).map((c) => c.toLowerCase()),
    }));

    if (filterDept) {
      const d = departments.find(x => x.id === filterDept || x.department_id === filterDept);
      const code = String(d?.department_id || filterDept).toLowerCase();
      rows = rows.filter((r) => r.depts.includes(code));
    }

    // ดูได้เฉพาะโปรเจกต์ที่เห็นรายละเอียด (baseline เป็นข้อมูลแผนงาน ไม่ใช่ข้อมูลสรุป)
    if (behindBaseline) rows = rows.filter((r) => r.behind && canSee(r.id));

    // สถานะ: active = ยังไม่จบ, overdue = เลยกำหนด, done, hold, cancel
    if (statusFilter) {
      rows = rows.filter((r) => {
        const st = r.status;
        if (statusFilter === "overdue") return r.overdue;
        if (statusFilter === "done") return isDoneStatus(st);
        if (statusFilter === "hold") return isHoldStatus(st);
        if (statusFilter === "cancel") return isCancelStatus(st);
        if (statusFilter === "active") return !isDoneStatus(st) && !isCancelStatus(st);
        return true;
      });
    }

    // เรียง: code = รหัสใหม่ก่อน, due = กำหนดส่งใกล้สุดก่อน, updated = แก้ล่าสุดก่อน, name
    const byText = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
    rows.sort((a, b) => {
      if (sort === "due") return byText(a.end || "9999", b.end || "9999");
      if (sort === "updated") return byText(b.updated, a.updated);
      if (sort === "name") return byText(a.name, b.name);
      return byText(b.code, a.code);
    });

    total = rows.length;
    totalPages = Math.ceil(total / limit);
    const offset = (page - 1) * limit;
    const pageRows = rows.slice(offset, offset + limit);

    // ขั้นที่ 2: ดึงข้อมูลเต็มเฉพาะโปรเจกต์ในหน้านี้
    const full = await prisma.project.findMany({
      where: { id: { in: pageRows.map((r) => r.id) } },
      include: {
        managers: { select: { user_id: true } },
        departments: { select: { department_id: true } },
      },
    });
    const fullById = new Map(full.map((p) => [p.id, p]));
    paginatedProjects = pageRows
      .map((r) => {
        const proj: any = fullById.get(r.id);
        if (!proj) return null;
        // โปรเจกต์ที่เห็นรายละเอียดไม่ได้ (แผนกอื่น): ส่งเฉพาะฟิลด์สรุปที่ตาราง/การ์ดแสดง
        // ไม่ส่ง custom_columns / progress / priority / project_email_update / customer ฯลฯ ไปเบราว์เซอร์
        if (!canSee(String(proj.id))) {
          return { ...lockedProjectSummary(proj, r.status, fetchedDepts as any[]), _overdue: r.overdue };
        }
        return {
          ...proj,
          status: r.status,
          _overdue: r.overdue,
          start_date: proj.start_date || "",
          end_date: proj.end_date || "",
          created_at: proj.created_at ? proj.created_at.toISOString() : "",
          updated_at: proj.updated_at ? proj.updated_at.toISOString() : "",
          project_email_update: proj.project_email_update || "",
          _locked: !canSee(String(proj.id)),
          _managerIds: projectManagerIds(proj),
          _deptCodes: projectDepartmentCodes(proj, fetchedDepts as any[]),
        };
      })
      .filter(Boolean);
  } catch (error: unknown) {
    const err = error as Error;
    console.error("Failed to fetch projects:", err);
    errorMsg = err.message;
  }

  const groupedProjects = paginatedProjects.reduce((acc, project) => {
    let year = '';
    const match = (project.project_code || '').match(/^(\d{2})/);
    if (match) {
      year = `20${match[1]}`;
    } else {
      const d = parseSafeDate(project.start_date);
      year = d ? d.getFullYear().toString() : 'Other';
    }
    if (!acc[year]) acc[year] = [];
    acc[year].push(project);
    return acc;
  }, {} as Record<string, any[]>);

  const sortedYears = Object.keys(groupedProjects).sort((a, b) => {
    if (a === 'Other') return 1;
    if (b === 'Other') return -1;
    return parseInt(b) - parseInt(a);
  });

  const canImport = ctx ? (await getRolePermissions(ctx)).projectEditScope === "GLOBAL" : false;
  const qs = (extra: Record<string, string | undefined>) => {
    const u = new URLSearchParams();
    const merged = {
      scope,
      search: search || undefined,
      dept_filter: filterDept,
      view: view === "cards" ? "cards" : undefined,
      status: statusFilter || undefined,
      sort: sort !== "code" ? sort : undefined,
      [BASELINE_FILTER_PARAM]: behindBaseline ? BASELINE_FILTER_BEHIND : undefined,
      // คง view ที่เลือกไว้ (เมนู Views จะแสดงว่าตัวกรองถูกเปลี่ยน)
      [SAVED_VIEW_PARAM]: savedView,
      ...extra,
    };
    Object.entries(merged).forEach(([k, v]) => { if (v) u.set(k, v); });
    const str = u.toString();
    return str ? `/projects?${str}` : '/projects';
  };

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-700">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <FolderKanban className="w-8 h-8 text-emerald-600" />
            Projects Portfolio
          </h1>
          <p className="text-slate-500 mt-1">Track every department's projects in one place</p>
        </div>
        <div className="flex items-center gap-2">
          {canImport && (
            <Link href="/projects/import" className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
              Import from sheet
            </Link>
          )}
          <AddProjectButton users={users} departments={departments} />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Link href={qs({ scope: 'mine', page: undefined })}>
          <Badge variant={scope === 'mine' ? 'default' : 'outline'} className={`cursor-pointer px-3 py-1.5 text-sm rounded-full ${scope === 'mine' ? 'bg-emerald-600 hover:bg-emerald-700' : 'hover:bg-slate-100 text-slate-600'}`}>
            My projects / department
          </Badge>
        </Link>
        <Link href={qs({ scope: 'all', page: undefined })}>
          <Badge variant={scope === 'all' ? 'default' : 'outline'} className={`cursor-pointer px-3 py-1.5 text-sm rounded-full ${scope === 'all' ? 'bg-slate-800 hover:bg-slate-900' : 'hover:bg-slate-100 text-slate-600'}`}>
            All departments (list / report issues)
          </Badge>
        </Link>
      </div>

      {/* ค้นหา / สถานะ / เรียง / มุมมอง */}
      <div className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-2 sm:flex-row sm:items-center">
        <form action="/projects" method="get" className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            name="search"
            defaultValue={search}
            placeholder="Search code, project name or customer"
            className="h-9 w-full rounded-lg border border-slate-200 pl-8 pr-3 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
          />
          {scope === "all" && <input type="hidden" name="scope" value="all" />}
          {filterDept && <input type="hidden" name="dept_filter" value={filterDept} />}
          {view === "cards" && <input type="hidden" name="view" value="cards" />}
          {statusFilter && <input type="hidden" name="status" value={statusFilter} />}
          {sort !== "code" && <input type="hidden" name="sort" value={sort} />}
          {behindBaseline && <input type="hidden" name={BASELINE_FILTER_PARAM} value={BASELINE_FILTER_BEHIND} />}
          {savedView && <input type="hidden" name={SAVED_VIEW_PARAM} value={savedView} />}
        </form>
        <div className="flex flex-wrap items-center gap-1">
          {([["", "All"], ["active", "Active"], ["overdue", "Overdue"], ["hold", "On Hold"], ["done", "Done"]] as const).map(([k, label]) => (
            <Link
              key={k || "all"}
              href={qs({ status: k || undefined, page: undefined })}
              className={`rounded-full border px-2.5 py-1 text-xs font-medium ${statusFilter === k ? "border-slate-800 bg-slate-800 text-white" : "border-slate-200 text-slate-600 hover:bg-slate-50"}`}
            >
              {label}
            </Link>
          ))}
          <Link
            href={qs({ [BASELINE_FILTER_PARAM]: behindBaseline ? undefined : BASELINE_FILTER_BEHIND, page: undefined })}
            title="Projects whose current end date is later than their baseline"
            className={`rounded-full border px-2.5 py-1 text-xs font-medium ${behindBaseline ? "border-rose-600 bg-rose-600 text-white" : "border-slate-200 text-slate-600 hover:bg-slate-50"}`}
          >
            Behind baseline
          </Link>
        </div>
        <div className="flex items-center gap-1">
          {([["code", "Code"], ["due", "Due date"], ["updated", "Last updated"]] as const).map(([k, label]) => (
            <Link
              key={k}
              href={qs({ sort: k === "code" ? undefined : k, page: undefined })}
              className={`rounded-md px-2 py-1 text-xs ${sort === k ? "bg-emerald-50 font-semibold text-emerald-700" : "text-slate-500 hover:bg-slate-50"}`}
            >
              {label}
            </Link>
          ))}
          <span className="mx-1 h-5 w-px bg-slate-200" />
          <Link href={qs({ view: undefined, page: undefined })} title="List" aria-label="List view"
            className={`rounded-md p-1.5 ${view === "list" ? "bg-emerald-50 text-emerald-700" : "text-slate-400 hover:bg-slate-50"}`}>
            <List className="h-4 w-4" />
          </Link>
          <Link href={qs({ view: "cards", page: undefined })} title="Cards" aria-label="Card view"
            className={`rounded-md p-1.5 ${view === "cards" ? "bg-emerald-50 text-emerald-700" : "text-slate-400 hover:bg-slate-50"}`}>
            <LayoutGrid className="h-4 w-4" />
          </Link>
          <span className="mx-1 h-5 w-px bg-slate-200" />
          <SavedViewsMenu page="projects" />
        </div>
      </div>
      <p className="-mt-3 px-1 text-xs text-slate-400">{total} projects</p>

      {scope === 'all' && departments.length > 0 && (
        <div className="flex flex-wrap gap-2 items-center bg-slate-50/50 p-3 rounded-xl border border-slate-100">
          <span className="text-sm font-medium text-slate-500 mr-2">Filter by Department:</span>
          <Link href={qs({ dept_filter: undefined })}>
            <Badge variant={!filterDept ? "default" : "outline"} className={`cursor-pointer px-3 py-1.5 text-sm rounded-full transition-colors ${!filterDept ? 'bg-slate-800 hover:bg-slate-900' : 'hover:bg-slate-100 text-slate-600'}`}>
              All Departments
            </Badge>
          </Link>
          {departments.map(dept => (
            <Link key={dept.id} href={qs({ dept_filter: dept.id })}>
              <Badge variant={filterDept === dept.id ? "default" : "outline"} className={`cursor-pointer px-3 py-1.5 text-sm rounded-full transition-colors ${filterDept === dept.id ? 'bg-emerald-600 hover:bg-emerald-700' : 'hover:bg-slate-100 text-slate-600'}`}>
                {dept.name}
              </Badge>
            </Link>
          ))}
        </div>
      )}

      {errorMsg && (
        <div className="bg-red-50 text-red-600 p-4 rounded-xl border border-red-100 flex items-start gap-3 shadow-sm">
          <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
          <div>
            <h3 className="font-semibold">Failed to load projects</h3>
            <p className="text-sm mt-1">{errorMsg}</p>
          </div>
        </div>
      )}

      {!errorMsg && paginatedProjects.length === 0 && (
        <Card className="border-dashed border-2 bg-slate-50/50">
          <CardContent className="flex flex-col items-center justify-center py-12 text-center">
            <div className="w-16 h-16 bg-slate-100 rounded-full flex items-center justify-center mb-4">
              <FolderKanban className="w-8 h-8 text-slate-400" />
            </div>
            <h3 className="text-lg font-semibold text-slate-900">No Projects Found</h3>
            <p className="text-slate-500 mt-1 max-w-sm">
              We couldn't find any projects matching your criteria.
            </p>
          </CardContent>
        </Card>
      )}

      {view === "list" && paginatedProjects.length > 0 && (
        <ProjectListTable projects={paginatedProjects} users={users} departments={departments} canBulk={canImport} />
      )}

      <div className={view === "list" ? "hidden" : "space-y-10"}>
        {view === "cards" && sortedYears.map(year => (
          <div key={year} className="space-y-4">
            <div className="flex items-center gap-4">
              <h3 className="text-xl font-bold text-slate-800 shrink-0">{year}</h3>
              <div className="h-[2px] bg-emerald-100 flex-1"></div>
            </div>
            <div className="grid gap-6 grid-cols-[repeat(auto-fill,minmax(min(100%,350px),1fr))]">
              {groupedProjects[year].map((project: any, index: number) => {
                const projectId = project.project_code || `project-${index}`;
                const isOverdue = Boolean(project._overdue);
                return (
                  <Link href={`/projects/${encodeURIComponent(project.id)}`} key={project.id}>
                    <Card
                      className={`group overflow-hidden shadow-sm hover:shadow-xl transition duration-300 bg-white h-full relative ${
                        isOverdue 
                          ? 'border-2 border-rose-500 shadow-rose-100 hover:border-rose-600' 
                          : 'border border-slate-200/60 hover:border-emerald-200/60'
                      }`}
                    >
                      {project.color && (
                        <>
                          <div 
                            className="absolute top-0 left-0 w-full h-1.5 opacity-90 group-hover:opacity-100 transition-opacity z-10" 
                            style={{ backgroundColor: project.color as string }}
                          ></div>
                          <div 
                            className="absolute top-0 left-0 w-full h-24 opacity-[0.08] group-hover:opacity-[0.12] transition-opacity pointer-events-none z-0" 
                            style={{ background: `linear-gradient(to bottom, ${project.color}, transparent)` }}
                          ></div>
                        </>
                      )}
                      {isOverdue && (
                        <div className="bg-rose-500 text-white text-[11px] font-bold px-3 py-1.5 flex items-center justify-center gap-1.5 shadow-sm relative z-10">
                          <AlertCircle className="w-3.5 h-3.5 animate-pulse" />
                          Project overdue — follow up on progress now
                        </div>
                      )}
                      <CardHeader className="pb-4 relative pt-5 z-10">
                        <div className="flex justify-between items-start mb-2">
                          <div className="flex gap-2">
                            <Badge variant="outline" className="font-mono text-xs text-emerald-600 bg-emerald-50 border-emerald-100">
                              {project.project_code || 'N/A'}
                            </Badge>
                            <StatusBadge status={project.status} kind="project" />
                            {isOverdue && <StatusBadge statusKey="overdue" />}
                          </div>
                          {project._locked ? (
                            <span title="Other department: summary view and issue reporting only" className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-500">
                              <Lock className="w-3 h-3" /> Other dept.
                            </span>
                          ) : (
                            <div className="flex items-center gap-1 z-10 relative">
                              <EditProjectButton users={users} departments={departments} project={project} />
                              <DeleteProjectButton project={project} iconOnly />
                            </div>
                          )}
                        </div>
                        <div className="min-h-[56px] flex flex-col justify-start">
                          <div className="relative inline-block w-fit">
                            <CardTitle 
                              className="text-xl leading-tight group-hover:text-emerald-700 transition-colors pb-1 line-clamp-2 text-slate-800"
                              title={project.project_name || 'Untitled Project'}
                            >
                              {project.project_name || 'Untitled Project'}
                            </CardTitle>
                            <div 
                              className={`absolute bottom-0 left-0 w-full h-0.5 transform origin-left scale-x-0 group-hover:scale-x-100 transition-transform duration-500 ${project.color ? '' : 'bg-gradient-to-r from-emerald-500 to-purple-500'}`}
                              style={project.color ? { backgroundColor: project.color as string } : {}}
                            ></div>
                          </div>
                        </div>
                      </CardHeader>
                      <CardContent>
                        <div className="space-y-4">
                          <div className="grid grid-cols-2 gap-3 text-sm">
                            {project.start_date && (
                              <div className="flex items-center gap-2 text-slate-600 bg-slate-50 p-2 rounded-lg">
                                <Calendar className="w-4 h-4 text-slate-400" />
                                <div>
                                  <p className="text-[10px] uppercase font-semibold text-slate-400">Start</p>
                                  <p className="font-medium">{formatDateDDMMYYYY(project.start_date) || project.start_date}</p>
                                </div>
                              </div>
                            )}
                            {project.end_date && (
                              <div className={`flex items-center gap-2 p-2 rounded-lg ${isOverdue ? 'bg-rose-50 text-rose-700' : 'bg-slate-50 text-slate-600'}`}>
                                <Clock className={`w-4 h-4 ${isOverdue ? 'text-rose-500 animate-[bounce_2s_infinite]' : 'text-slate-400'}`} />
                                <div>
                                  <p className={`text-[10px] uppercase font-semibold ${isOverdue ? 'text-rose-500' : 'text-slate-400'}`}>Target</p>
                                  <p className="font-medium">{formatDateDDMMYYYY(project.end_date) || project.end_date}</p>
                                </div>
                              </div>
                            )}
                          </div>
                          <div className="pt-2 border-t border-slate-100">
                            <div className="text-xs text-slate-500 space-y-1.5 line-clamp-3">
                              {Object.entries(project)
                                .filter(([k]) => !['id', 'project_code', 'project_name', 'status', 'start_date', 'end_date', 'color', 'created_at', 'updated_at', 'manager_id', 'department_id', 'customer_id', 'parent_project_id', 'managers', 'departments', 'custom_columns', 'progress', 'project_email_update'].includes(k.toLowerCase()) && !k.startsWith('_') && project[k] && project[k] !== '-')
                                .slice(0, 3)
                                .map(([key, value]) => {
                                  let displayValue = String(value);
                                  // แผนกเก็บเป็น id คั่น comma → แสดงเป็นชื่อแผนก
                                  if (key.toLowerCase() === 'department') {
                                    displayValue = displayValue
                                      .split(',')
                                      .map(v => v.trim())
                                      .filter(Boolean)
                                      .map(v => {
                                        const d = departments.find(dep =>
                                          String(dep.id) === v || String(dep.department_id) === v || String(dep.name) === v
                                        );
                                        return d?.name || v;
                                      })
                                      .join(', ');
                                  }
                                  return (
                                    <div key={key} className="flex gap-2">
                                      <span className="font-medium text-slate-700 capitalize shrink-0">{key.replace(/_id$/, '').replace(/_/g, ' ')}:</span>
                                      <span className="truncate" title={displayValue}>{displayValue}</span>
                                    </div>
                                  );
                                })}
                                {(project._managerIds as string[]).length > 0 && (
                                  <div className="flex gap-2">
                                    <span className="font-medium text-slate-700 shrink-0">Responsible:</span>
                                    <span className="truncate">
                                      {(project._managerIds as string[])
                                        .map((mid) => {
                                          const mUser = users.find(u => String(u.id) === mid || String(u.emp_id) === mid);
                                          return mUser ? shortPersonName(mUser) : mid;
                                        })
                                        .join(', ')}
                                    </span>
                                  </div>
                                )}
                            </div>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  </Link>
                )
              })}
            </div>
          </div>
        ))}
      </div>
      
      {totalPages > 1 && (
        <Pagination currentPage={page} totalPages={totalPages} />
      )}
    </div>
  )
}
