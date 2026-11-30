import { getSessionContext, getProjectAccess, getRolePermissions } from "@/lib/permissions";
import dynamic from "next/dynamic"
import { StatCards } from "@/components/dashboard/StatCards"
import { getServerSession } from "next-auth/next"

// Dynamically import heavy components
const DepartmentRecentActivity = dynamic(() => import("@/components/dashboard/DepartmentRecentActivity").then(mod => mod.DepartmentRecentActivity), { loading: () => <div className="h-64 animate-pulse bg-slate-100 rounded-xl"></div> })
const DepartmentProjects = dynamic(() => import("@/components/dashboard/DepartmentProjects").then(mod => mod.DepartmentProjects), { loading: () => <div className="h-64 animate-pulse bg-slate-100 rounded-xl"></div> })
const TeamWorkload = dynamic(() => import("@/components/dashboard/TeamWorkload").then(mod => mod.TeamWorkload), { loading: () => <div className="h-64 animate-pulse bg-slate-100 rounded-xl"></div> })
const WeeklyTeamPlans = dynamic(() => import("@/components/dashboard/WeeklyTeamPlans").then(mod => mod.WeeklyTeamPlans), { loading: () => <div className="h-48 animate-pulse bg-slate-100 rounded-xl"></div> })
const NeedsAttention = dynamic(() => import("@/components/dashboard/NeedsAttention").then(mod => mod.NeedsAttention), { loading: () => <div className="h-64 animate-pulse bg-slate-100 rounded-xl"></div> })
const StatusOverview = dynamic(() => import("@/components/dashboard/StatusOverview").then(mod => mod.StatusOverview), { loading: () => <div className="h-64 animate-pulse bg-slate-100 rounded-xl"></div> })
const RecentTasks = dynamic(() => import("@/components/dashboard/RecentTasks").then(mod => mod.RecentTasks), { loading: () => <div className="h-64 animate-pulse bg-slate-100 rounded-xl"></div> })

import { authOptions } from "@/app/api/auth/[...nextauth]/route"
import { fetchProjects, fetchRecentTasks, fetchTeamWorkload, fetchPlans, fetchActivityLogs } from "@/services/serverApi"
import { TaskData, ProjectData, UserData } from "@/interfaces"
import { startOfWeek, endOfWeek, parseISO, isWithinInterval } from "date-fns"
import { isStatusExempt } from "@/utils/status"

export default async function Dashboard() {
  const session = await getSessionContext();
  const token = session?.token;
  const userEmail = session?.email;

  let myDept = session?.department || "";
  const myRole = session?.role_system || "";
  // เห็นทั้งองค์กรตามตาราง Role (เดิมเช็กจากชื่อ role "super admin" ทำให้ Admin ที่มีสิทธิ์ GLOBAL ถูกกรอง)
  const isSuperUser = session ? (await getRolePermissions(session)).viewScope === "GLOBAL" : false;
  void myRole;

  let myDeptName = myDept;

  let tasks: TaskData[] = [];
  let projects: ProjectData[] = [];
  let users: UserData[] = [];
  let plans: any[] = [];
  let logs: any[] = [];
  let departments: any[] = [];

  try {
    if (token) {
      const [tasksRes, projectsRes, usersRes, plansRes, logsRes, deptsRes] = await Promise.all([
        fetchRecentTasks(token),
        fetchProjects(token),
        fetchTeamWorkload(token),
        fetchPlans(token),
        fetchActivityLogs(token),
        import("@/services/serverApi").then(m => m.fetchDepartments(token))
      ]);

      tasks = tasksRes || [];
      projects = projectsRes || [];
      users = usersRes || [];
      plans = plansRes || [];
      logs = logsRes || [];
      departments = deptsRes || [];

      // Filter out NONE from stats
      projects = projects.filter((p: ProjectData) => p.project_code !== 'NONE');

      // นับเฉพาะโปรเจกต์ที่ผู้ใช้เห็นรายละเอียดได้ (กฎเดียวกับหน้า Projects)
      if (session) {
        const access = await getProjectAccess(session);
        if (!access.all) {
          projects = projects.filter((p: ProjectData) => access.ids.has(String(p.id)));
        }
      }

      // 1. Resolve Assignees and Project Codes for Tasks
      const idToEmail: Record<string, string> = {};
      const idToName: Record<string, string> = {};
      const idToColor: Record<string, string> = {};
      const emailToName: Record<string, string> = {};
      users.forEach(u => {
        if (u.id) {
          idToEmail[u.id] = (u.email || '').toLowerCase();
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
          if (code && name) {
            idToProjectCode[p.id] = `${code} - ${name}`;
          } else {
            idToProjectCode[p.id] = name || code || p.id;
          }
        }
      });

      tasks = tasks.map((task: any) => {
        const assigneeIds = (task.assignee_id || task.assignee || '').split(',').map((id: string) => id.trim()).filter(Boolean);
        const emails = assigneeIds.map((id: string) => idToEmail[id] || '').filter(Boolean);
        const names = assigneeIds.map((id: string) => idToName[id] || '').filter(Boolean);
        return {
          ...task,
          assignee: names.length > 0 ? names.join(', ') : task.assignee, // overwrite with names for UI
          owner_email: emails.join(', '), // Add owner_email so RecentTasks can match it
          project_code: task.project_id ? (idToProjectCode[task.project_id] || task.project_id) : ''
        };
      });

      // 2. Compute active_tasks and resolve department names
      const deptMap: Record<string, string> = {};
      departments.forEach(d => {
        if (d.id && d.name) deptMap[d.id] = d.name;
      });

      if (userEmail) {
        const meUser = users.find(u => (u.email || '').toLowerCase() === userEmail.toLowerCase());
        if (meUser && meUser.department_id) {
          myDept = meUser.department_id;
        }
      }

      myDeptName = deptMap[myDept] || myDept;

      users = users.map((usr: any) => {
        const uid = usr.id || '';
        const rawDeptId = usr.department_id || usr.department || '';
        const resolvedDeptName = deptMap[rawDeptId] || rawDeptId;

        let activeCount = 0;
        if (uid) {
          tasks.forEach((task: any) => {
            const isDone = isStatusExempt(task.status || '');
            const assignees = (task.assignee_id || task.assignee || '').split(',').map((id: string) => id.trim());
            if (!isDone && assignees.includes(uid)) {
              activeCount++;
            }
          });
        }
        return { 
          ...usr, 
          active_tasks: activeCount,
          department_id: rawDeptId,
          department: resolvedDeptName // Set the friendly name for UI
        };
      });

      // Filter Team Workload to only show users in the same department, unless superAdmin
      if (myDept && !isSuperUser) {
        users = users.filter((u: UserData) => (u.department_id || u.department || "") === myDept);

        // Filter tasks to only those assigned to department members, OR belonging to a department project
        const deptEmails = new Set(users.map(u => (u.email || '').toLowerCase()).filter(Boolean));
        const deptProjectIds = new Set(projects.filter(p => (p.department || '') === myDept).map(p => p.id));

        tasks = tasks.filter(t => {
          const assignees = (t.assignee_id || t.assignee || '').split(',').map((id: string) => id.trim());
          const assigneeEmails = assignees.map((id: string) => (idToEmail[id] || '').toLowerCase()).filter(Boolean);

          if (assigneeEmails.length > 0) {
            return assigneeEmails.some(e => deptEmails.has(e));
          }

          // If no assignee, check if it belongs to a project in this department
          return deptProjectIds.has(t.project_id);
        });
      }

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

      if (myDept && !isSuperUser) {
        const deptEmails = new Set(users.map(u => (u.email || '').toLowerCase()).filter(Boolean));
        logs = logs.filter(l => {
          if (!l.user_email) return false;
          return deptEmails.has(l.user_email.toLowerCase());
        });
      }
    }
  } catch (error) {
    console.error("Dashboard fetch error:", error);
  }

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-700">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-bold tracking-tight text-slate-900">Dashboard</h1>
        <p className="text-slate-500">What needs your attention today: your tasks, your department's projects and this week's plans</p>
      </div>

      <StatCards tasks={tasks} projects={projects} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3 mt-3">
        <div className="lg:col-span-2 flex flex-col gap-6">
          <NeedsAttention projects={projects} tasks={tasks} />
          <DepartmentProjects projects={projects} tasks={tasks} />
          <TeamWorkload users={users} tasks={tasks} projects={projects} isSuperAdmin={isSuperUser} />
          <div className="mt-2">
            <WeeklyTeamPlans plans={plans} users={users} currentUserId={session?.id || ""} />
          </div>
        </div>
        <div className="lg:col-span-1 flex flex-col gap-6">
          <StatusOverview tasks={tasks} title={isSuperUser ? "All Teams Tasks Status" : `Team ${myDeptName} Tasks Status`} />
          <RecentTasks tasks={tasks} userEmail={userEmail || ""} />
          <DepartmentRecentActivity logs={logs} />
        </div>
      </div>
    </div>
  );
}
