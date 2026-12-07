import { redirect } from "next/navigation";
import { getServerSession } from "next-auth/next"
import { PUBLIC_USER_SELECT } from "@/lib/publicUser";
import { authOptions } from "@/app/api/auth/[...nextauth]/route"
import { prisma } from "@/lib/prisma"
import { getSessionContext, getRolePermissions, getProjectAccess, canManageTask, isActiveContext } from "@/lib/permissions"
import { dependencyFlags } from "@/lib/taskDependencyService"
import { AlertCircle, ListTodo } from "lucide-react"

import { TasksWorkspace } from "@/components/tasks/TasksWorkspace"
import Link from "next/link"

export const dynamic = 'force-dynamic';

export default async function TasksPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  const ctx = await getSessionContext();
  // บัญชีที่ยังไม่ active (pending / ไม่มีในระบบ) ห้ามดึงข้อมูล — layout แสดง popup แต่ page ยังรันและส่งข้อมูลออกไปได้
  if (ctx && !isActiveContext(ctx)) redirect("/");
  const session = ctx;
  const sp = await searchParams;
  // ค่าเริ่มต้น: งานที่ยังเปิดอยู่ + งานที่ปิดใน 60 วันล่าสุด (ไม่ลากงานเก่าทั้งหมดมาทุกครั้ง)
  const showAllClosed = sp.closed === "all";
  let hiddenClosed = 0;

  let allTasks: any[] = [];
  let allUsers: any[] = [];
  let errorMsg = null;
  let department = ctx?.department || "";
  
  const myRole = session?.role_system || "";
  const isSuperUser = ctx ? (await getRolePermissions(ctx)).viewScope === "GLOBAL" : false;
  void myRole;

  try {
    if (!ctx) throw new Error("Unauthorized");

    // สิทธิ์: เห็น task ของโปรเจกต์ที่เข้าถึงได้ + task ที่ได้รับมอบหมายเอง — กรองในฐานข้อมูล
    const access = isSuperUser ? null : await getProjectAccess(ctx);
    const accessWhere =
      !access || access.all
        ? {}
        : {
            OR: [
              { project_id: { in: [...access.ids] } },
              ...(ctx.id ? [{ assignee_id: { contains: ctx.id } }] : []),
            ],
          };
    const closedConds = ["done", "complete", "cancel"].map((k) => ({
      status: { contains: k, mode: "insensitive" as const },
    }));
    const cutoff = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000);
    const recentWhere = showAllClosed
      ? {}
      : { OR: [{ NOT: { OR: closedConds } }, { updated_at: { gte: cutoff } }] };
    const where = { AND: [accessWhere, recentWhere] };

    const [tasksRaw, usersRaw, projectsRaw, closedCount] = await Promise.all([
      prisma.task.findMany({
        where,
        orderBy: [
          { due_date: 'desc' },
          { start_date: 'desc' }
        ],
        take: 5000,
      }),
      prisma.user.findMany({ select: PUBLIC_USER_SELECT }),
      prisma.project.findMany({
        select: {
          id: true,
          project_code: true,
          project_name: true,
          color: true,
          department: true,
          manager_id: true,
          managers: { select: { user_id: true } },
          departments: { select: { department_id: true } },
        },
      }),
      showAllClosed
        ? Promise.resolve(0)
        : prisma.task.count({ where: { AND: [accessWhere, { OR: closedConds }, { updated_at: { lt: cutoff } }] } }),
    ]);
    hiddenClosed = closedCount;

    allUsers = usersRaw;

    // 1. Map users to get email and name
    const idToEmail: Record<string, string> = {};
    const idToName: Record<string, string> = {};
    usersRaw.forEach((u) => {
      if (u.id) {
        idToEmail[u.id] = (u.email || '').toLowerCase();
        idToName[u.id] = u.name_en || u.name_th || u.email || '';
      }
    });

    // 2. Map project ID to Project Details
    const idToProjectCode: Record<string, string> = {};
    const idToProjectName: Record<string, string> = {};
    const idToProjectColor: Record<string, string> = {};
    const deptProjectIds = new Set<string>();
    
    projectsRaw.forEach((p) => {
      if (p.id) {
        idToProjectCode[p.id] = p.project_code && p.project_code !== 'NONE' ? p.project_code : (p.project_name || p.id);
        idToProjectName[p.id] = p.project_name || "";
        idToProjectColor[p.id] = p.color || "";
      }
      if ((p.department || '') === department) {
        deptProjectIds.add(p.id);
      }
    });

    let mappedTasks = tasksRaw.map((rawTask: any) => {
      const pCode = rawTask.project_id ? idToProjectCode[rawTask.project_id] : "";
      const pName = rawTask.project_id ? idToProjectName[rawTask.project_id] : "";
      const pColor = rawTask.project_id ? idToProjectColor[rawTask.project_id] : "";
      
      const assigneeIds = (rawTask.assignee_id || '').split(',').map((id: string) => id.trim()).filter(Boolean);
      const names = assigneeIds.map((id: string) => idToName[id] || null).filter(Boolean);
      
      const finalAssignee = names.length > 0 ? names.join(', ') : (rawTask.assignee_name || "-");

      return {
        ...rawTask,
        project_code: pCode,
        project_name: pName,
        project_color: pColor,
        assignee: finalAssignee,
        // serialize dates for client
        start_date: rawTask.start_date || "",
        due_date: rawTask.due_date || "",
        created_at: rawTask.created_at ? rawTask.created_at.toISOString() : "",
        updated_at: rawTask.updated_at ? rawTask.updated_at.toISOString() : "",
      };
    });

    // 3. กรองตามสิทธิ์ซ้ำอีกชั้น (assignee_id เป็นข้อความคั่นด้วย , ให้แน่ใจว่าตรงทั้ง id)
    if (ctx && access && !access.all) {
      const me = (ctx.id || '').toLowerCase();
      const myEmail = ctx.email.toLowerCase();
      mappedTasks = mappedTasks.filter(t => {
        if (t.project_id && (access.all || access.ids.has(t.project_id))) return true;
        const ids = (t.assignee_id || '').split(',').map((id: string) => id.trim().toLowerCase()).filter(Boolean);
        return ids.includes(me) || ids.some((id: string) => (idToEmail[id] || '').toLowerCase() === myEmail);
      });
    }
    void department;

    // สิทธิ์ต่อ task (กติกาเดียวกับ server): ฟอร์มแก้งานล็อกช่องที่ผู้รับงานแก้ไม่ได้
    if (ctx) {
      const projectById = new Map(projectsRaw.map((p) => [p.id, p]));
      mappedTasks = await Promise.all(
        mappedTasks.map(async (t: any) => ({
          ...t,
          can_manage: await canManageTask(ctx, t, projectById.get(t.project_id) ?? null),
        }))
      );
    }

    // ป้าย dependency (Phase 6): นับงานที่ต้องรอ + วันเริ่มขัด — query รวม 2 ครั้ง
    const flags = await dependencyFlags(mappedTasks.map((t) => t.id));
    if (flags.size) {
      mappedTasks = mappedTasks.map((t) => {
        const f = flags.get(t.id);
        return f ? { ...t, waiting_on: f.waiting_on, date_conflict: f.date_conflict } : t;
      });
    }

    allTasks = mappedTasks;

  } catch (error: unknown) {
    const err = error as Error;
    console.error("Failed to fetch tasks:", err);
    errorMsg = err.message;
  }

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-700 w-full h-full flex flex-col">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
          <ListTodo className="w-8 h-8 text-emerald-600" />
          Tasks & Workspace
        </h1>
        <p className="text-slate-500 mt-1">Find and edit tasks: the list shows every task you can see; the board shows only yours</p>
      </div>

      {errorMsg ? (
        <div className="bg-red-50 text-red-600 p-4 rounded-xl border border-red-100 flex items-start gap-3 shadow-sm">
          <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
          <div>
            <h3 className="font-semibold">Failed to load tasks</h3>
            <p className="text-sm mt-1">{errorMsg}</p>
          </div>
        </div>
      ) : (
        <>
          {(hiddenClosed > 0 || showAllClosed) && (
            <p className="-mt-2 text-xs text-slate-500">
              {showAllClosed ? (
                <>Showing all closed tasks · <Link href="/tasks" className="text-emerald-700 hover:underline">Hide tasks closed over 60 days ago</Link></>
              ) : (
                <>{hiddenClosed} tasks closed over 60 days ago are hidden · <Link href="/tasks?closed=all" className="text-emerald-700 hover:underline">Show all</Link></>
              )}
            </p>
          )}
          <TasksWorkspace tasks={allTasks} users={allUsers} department={department} />
        </>
      )}
    </div>
  )
}
