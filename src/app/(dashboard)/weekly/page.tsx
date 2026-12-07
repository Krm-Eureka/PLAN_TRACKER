import { redirect } from "next/navigation";
import { CalendarRange } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { getSessionContext, filterByDepartment, filterProjectsByDepartment, getRolePermissions, projectDepartmentCodes, isActiveContext } from "@/lib/permissions";
import { WeeklyBoard } from "@/components/weekly/WeeklyBoard";
import type { BoardTask } from "@/utils/weeklyBoard";
import { taskTypeOf } from "@/constants/taskTypes";

export const dynamic = "force-dynamic";

export default async function WeeklyPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/auth/signin");
  // บัญชีที่ยังไม่ active (pending / ไม่มีในระบบ) ห้ามดึงข้อมูล — layout แสดง popup แต่ page ยังรันและส่งข้อมูลออกไปได้
  if (!isActiveContext(ctx)) redirect("/");
  const sp = await searchParams;
  // Team Calendar = แผนกของฉันเป็นค่าเริ่มต้น; ผู้มีสิทธิ์ทั้งองค์กรสลับดูทุกแผนกได้
  const canSeeAll = (await getRolePermissions(ctx)).viewScope === "GLOBAL";
  const team: "mine" | "all" = canSeeAll && sp.team === "all" ? "all" : "mine";

  const [tasksRaw, projectsRaw, usersRaw] = await Promise.all([
    prisma.task.findMany({
      select: {
        id: true,
        task_name: true,
        status: true,
        start_date: true,
        due_date: true,
        update_date: true,
        assignee_id: true,
        assignee_name: true,
        project_id: true,
        custom_data: true,
      },
    }),
    prisma.project.findMany({
      select: {
        id: true,
        project_code: true,
        project_name: true,
        client_name: true,
        manager_id: true,
        department: true,
        departments: { select: { department_id: true } },
      },
    }),
    prisma.user.findMany({ select: { id: true, name_en: true, name_th: true, email: true, department_id: true } }),
  ]);
  const departments = await prisma.department.findMany({
    select: { id: true, department_id: true, name: true },
  });

  // สิทธิ์เดียวกับหน้าอื่น: เห็น task ถ้าเห็นโปรเจกต์ของมัน หรือ assignee อยู่ในขอบเขตที่เห็นได้
  const visibleProjects = await filterProjectsByDepartment(ctx, projectsRaw as unknown as Record<string, unknown>[]);
  const visibleProjectIds = new Set(visibleProjects.map((p) => String(p.id)));
  const visibleByAssignee = new Set(
    (await filterByDepartment(ctx, tasksRaw as unknown as Record<string, unknown>[], (t) => String(t.assignee_id || ""))).map(
      (t) => String(t.id)
    )
  );

  const projectById = new Map(projectsRaw.map((p) => [p.id, p]));
  // แผนกของฉัน: คนในแผนก + task ที่ยังไม่มีผู้รับของโปรเจกต์แผนกนี้ + งานของตัวเอง
  const me = usersRaw.find((u) => u.id === ctx.id);
  const myDept = (me?.department_id || ctx.department || "").toLowerCase();
  const deptUserIds = new Set(usersRaw.filter((u) => myDept && (u.department_id || "").toLowerCase() === myDept).map((u) => u.id));
  if (ctx.id) deptUserIds.add(ctx.id);
  const projectDepts = new Map(
    projectsRaw.map((p) => [p.id, projectDepartmentCodes(p, departments).map((d) => d.toLowerCase())])
  );
  const inMyTeam = (t: (typeof tasksRaw)[number]) => {
    const ids = String(t.assignee_id || "").split(",").map((x) => x.trim()).filter(Boolean);
    if (ids.length) return ids.some((id) => deptUserIds.has(id));
    return !!myDept && (projectDepts.get(t.project_id) || []).includes(myDept);
  };

  const tasks: BoardTask[] = tasksRaw
    .filter((t) => visibleProjectIds.has(t.project_id) || visibleByAssignee.has(t.id))
    .filter((t) => team === "all" || inMyTeam(t))
    .map((t) => {
      const p = projectById.get(t.project_id);
      return {
        id: t.id,
        task_name: t.task_name,
        status: t.status,
        start_date: t.start_date,
        due_date: t.due_date,
        update_date: t.update_date,
        assignee_name: t.assignee_name,
        project_id: t.project_id,
        project_code: p?.project_code ?? null,
        project_name: p?.project_name ?? null,
        client_name: p?.client_name ?? null,
        task_type: taskTypeOf(t.custom_data),
      };
    });

  return (
    <div className="space-y-4 animate-in fade-in duration-500">
      <div className="flex flex-col gap-1 print:hidden">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
          <CalendarRange className="w-7 h-7 text-emerald-600" />
          Team Calendar
        </h1>
        <p className="text-slate-500 text-sm">Tasks, site visits / leave and meetings in one place — by week, by month and workload per person</p>
      </div>
      <WeeklyBoard
        tasks={tasks}
        users={team === "all" ? usersRaw : usersRaw.filter((u) => deptUserIds.has(u.id))}
        team={team}
        canSeeAll={canSeeAll}
        teamUserIds={team === "all" ? null : [...deptUserIds]}
        projects={visibleProjects.map((p) => ({
          id: String(p.id),
          project_code: String(p.project_code || ""),
          project_name: String(p.project_name || ""),
          client_name: p.client_name ? String(p.client_name) : undefined,
        }))}
      />
    </div>
  );
}
