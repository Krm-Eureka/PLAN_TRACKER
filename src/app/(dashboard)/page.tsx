import { getSessionContext, getProjectAccess, getRolePermissions, myDepartmentScope, isActiveContext } from "@/lib/permissions";
import dynamic from "next/dynamic"
import { StatCards } from "@/components/dashboard/StatCards"

// Dynamically import heavy components
const DepartmentRecentActivity = dynamic(() => import("@/components/dashboard/DepartmentRecentActivity").then(mod => mod.DepartmentRecentActivity), { loading: () => <div className="h-64 animate-pulse bg-slate-100 rounded-xl"></div> })
const DepartmentProjects = dynamic(() => import("@/components/dashboard/DepartmentProjects").then(mod => mod.DepartmentProjects), { loading: () => <div className="h-64 animate-pulse bg-slate-100 rounded-xl"></div> })
const TeamWorkload = dynamic(() => import("@/components/dashboard/TeamWorkload").then(mod => mod.TeamWorkload), { loading: () => <div className="h-64 animate-pulse bg-slate-100 rounded-xl"></div> })
const WeeklyTeamPlans = dynamic(() => import("@/components/dashboard/WeeklyTeamPlans").then(mod => mod.WeeklyTeamPlans), { loading: () => <div className="h-48 animate-pulse bg-slate-100 rounded-xl"></div> })
const NeedsAttention = dynamic(() => import("@/components/dashboard/NeedsAttention").then(mod => mod.NeedsAttention), { loading: () => <div className="h-64 animate-pulse bg-slate-100 rounded-xl"></div> })
const StatusOverview = dynamic(() => import("@/components/dashboard/StatusOverview").then(mod => mod.StatusOverview), { loading: () => <div className="h-64 animate-pulse bg-slate-100 rounded-xl"></div> })
const RecentTasks = dynamic(() => import("@/components/dashboard/RecentTasks").then(mod => mod.RecentTasks), { loading: () => <div className="h-64 animate-pulse bg-slate-100 rounded-xl"></div> })

import { fetchProjects, fetchTeamWorkload, fetchPlans, fetchDepartments } from "@/services/serverApi"
import { recentActivityFor } from "@/lib/auditLogService"
import { fetchDashboardTaskRows, buildDashboardTaskData } from "@/lib/dashboardService"
import { ProjectData, TaskData, UserData } from "@/interfaces"
import { startOfWeek, endOfWeek, parseISO, isWithinInterval } from "date-fns"
import { buildDashboardTaskStats, workloadKey, DashboardTaskStats } from "@/utils/dashboardStats"

export default async function Dashboard() {
  const session = await getSessionContext();
  // บัญชีที่ยังไม่ active (pending / ไม่มีในระบบ) ห้ามดึงข้อมูล — layout แสดง popup แต่ page ยังรันและส่งข้อมูลออกไปได้
  if (session && !isActiveContext(session)) return null;
  const token = session?.token;
  const userEmail = session?.email;

  let myDept = session?.department || "";
  // เห็นทั้งองค์กรตามตาราง Role (เดิมเช็กจากชื่อ role "super admin" ทำให้ Admin ที่มีสิทธิ์ GLOBAL ถูกกรอง)
  const isSuperUser = session ? (await getRolePermissions(session)).viewScope === "GLOBAL" : false;

  let myDeptName = myDept;

  let tasks: TaskData[] = [];
  let stats: DashboardTaskStats = buildDashboardTaskStats([], []);
  let projects: ProjectData[] = [];
  let users: UserData[] = [];
  let plans: any[] = [];
  let logs: any[] = [];

  try {
    // ดึงข้อมูลเฉพาะบัญชีที่ active (เดิมเช็คแค่มี Google token)
    if (isActiveContext(session)) {
      // task: ดึงทุกแถว (คอลัมน์เท่าที่ใช้) เพื่อให้ตัวเลขทุกกล่องนับครบ — ไม่ใช้ fetchRecentTasks (take: 100) แล้ว
      const [taskRows, projectsRes, usersRes, plansRes, logsRes, departments] = await Promise.all([
        fetchDashboardTaskRows(),
        fetchProjects(token),
        fetchTeamWorkload(token),
        fetchPlans(token),
        // กฎเดียวกับ Audit Trail: ผู้ดู Audit ได้เห็นทั้งหมด, คนอื่นเห็นโปรเจกต์ที่ตัวเองเห็น + สิ่งที่ตัวเองทำ
        recentActivityFor(session, 50).catch((e) => { console.error("Dashboard activity error:", e); return []; }),
        fetchDepartments(token),
      ]);

      const allUsers: UserData[] = usersRes || [];
      plans = plansRes || [];
      logs = logsRes || [];

      // Filter out NONE from stats
      projects = (projectsRes || []).filter((p: ProjectData) => p.project_code !== 'NONE');

      // นับเฉพาะโปรเจกต์ที่ผู้ใช้เห็นรายละเอียดได้ (กฎเดียวกับหน้า Projects)
      if (session) {
        const access = await getProjectAccess(session);
        if (!access.all) {
          projects = projects.filter((p: ProjectData) => access.ids.has(String(p.id)));
        }
      }

      const idToName: Record<string, string> = {};
      const idToColor: Record<string, string> = {};
      const emailToName: Record<string, string> = {};
      allUsers.forEach(u => {
        if (u.id) {
          idToName[u.id] = u.name_en || u.name_th || u.email || '';
          idToColor[u.id] = u.color || '#94a3b8';
          if (u.email) {
            emailToName[u.email.toLowerCase()] = u.name_en || u.name_th || u.email;
          }
        }
      });

      const idToProjectCode: Record<string, string> = {};
      projects.forEach(p => {
        if (p.id) {
          const code = p.project_code && p.project_code !== 'NONE' ? p.project_code : '';
          const name = p.project_name || '';
          idToProjectCode[p.id] = code && name ? `${code} - ${name}` : (name || code || p.id);
        }
      });

      // Resolve department names
      const deptMap: Record<string, string> = {};
      // ผู้ใช้อ้างแผนกได้ทั้ง id (uuid) และรหัสแผนก (department_id เช่น "IT") — map ทั้งสองแบบ
      (departments || []).forEach((d: { id: string; name?: string | null; department_id?: string | null }) => {
        if (!d.name) return;
        if (d.id) deptMap[d.id] = d.name;
        if (d.department_id) deptMap[d.department_id] = d.name;
      });

      if (userEmail) {
        const meUser = allUsers.find(u => (u.email || '').toLowerCase() === userEmail.toLowerCase());
        if (meUser && meUser.department_id) {
          myDept = meUser.department_id;
        }
      }
      myDeptName = deptMap[myDept] || myDept;

      users = allUsers.map((usr: UserData) => {
        const rawDeptId = usr.department_id || usr.department || '';
        return { ...usr, department_id: rawDeptId, department: deptMap[rawDeptId] || rawDeptId };
      });

      // Team Workload แสดงเฉพาะคนในแผนก (รวมหน่วยย่อยใต้แผนก) ยกเว้นผู้ที่เห็นทั้งองค์กร
      const scopeDepartments = myDept && !isSuperUser && session ? await myDepartmentScope(session) : new Set<string>();
      if (scopeDepartments.size > 0) {
        users = users.filter((u: UserData) => scopeDepartments.has((u.department_id || "").toLowerCase()));
      }

      // task ทั้งหมดในขอบเขต + ตัวเลขทุกกล่อง (logic อยู่ใน lib/dashboardService + utils/dashboardStats)
      const taskData = buildDashboardTaskData({ rows: taskRows, allUsers, visibleUsers: users, projects, scopeDepartments });
      tasks = taskData.tasks;
      stats = taskData.stats;

      users = users.map(u => ({ ...u, active_tasks: stats.workload[workloadKey(u)]?.activeTasks ?? 0 }));

      // Filter Plans for current week and same department
      const validUserIds = new Set(users.map(u => u.id));
      const today = new Date();
      // Monday = 1, Sunday = 0, date-fns startOfWeek with weekStartsOn: 1 (Monday)
      const weekStart = startOfWeek(today, { weekStartsOn: 1 });
      const weekEnd = endOfWeek(today, { weekStartsOn: 1 });

      plans = plans.filter((plan: any) => {
        if (!validUserIds.has(plan.user_id)) return false;
        try {
          const planDate = parseISO(plan.start_date);
          return isWithinInterval(planDate, { start: weekStart, end: weekEnd });
        } catch {
          return false;
        }
      }).map((plan: any) => ({
        ...plan,
        name: idToName[plan.user_id] || plan.user_id,
        user_color: idToColor[plan.user_id] || '#94a3b8',
        project_code: plan.project_id ? (idToProjectCode[plan.project_id] || '') : ''
      }));

      // Enrich and filter logs
      logs = logs.map((log: any) => ({
        ...log,
        user_name: (log.user_email && emailToName[log.user_email.toLowerCase()]) ? emailToName[log.user_email.toLowerCase()] : (log.user_name || log.user_email)
      }));

    }
  } catch (error) {
    console.error("Dashboard fetch error:", error);
  }

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-700">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-bold tracking-tight text-slate-900">Dashboard</h1>
        <p className="text-slate-500">What needs your attention today: your tasks, your department&apos;s projects and this week&apos;s plans</p>
      </div>

      <StatCards taskStats={stats.cards} projects={projects} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3 mt-3">
        <div className="lg:col-span-2 flex flex-col gap-6">
          <NeedsAttention projects={projects} tasks={tasks} />
          <DepartmentProjects projects={projects} taskSummary={stats.byProject} />
          <TeamWorkload users={users} workload={stats.workload} isSuperAdmin={isSuperUser} />
          <div className="mt-2">
            <WeeklyTeamPlans plans={plans} users={users} currentUserId={session?.id || ""} />
          </div>
        </div>
        <div className="lg:col-span-1 flex flex-col gap-6">
          <StatusOverview breakdown={stats.breakdown} title={isSuperUser ? "All Teams Tasks Status" : `Team ${myDeptName} Tasks Status`} />
          <RecentTasks tasks={tasks} userEmail={userEmail || ""} />
          <DepartmentRecentActivity logs={logs} />
        </div>
      </div>
    </div>
  );
}
