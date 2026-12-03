import { unstable_cache } from "next/cache";
import { IS_TEST_MODE } from "@/lib/testMode";
import { ProjectData, TaskData, UserData } from "@/interfaces";
import { buildDashboardTaskStats, DashboardTaskStats, parseAssigneeIds, scopeTasksToDepartment } from "@/utils/dashboardStats";

/**
 * Service ข้อมูล task ของหน้า Dashboard
 *
 * เดิมหน้า Dashboard ใช้ fetchRecentTasks (take: 100) แล้วนับตัวเลขทุกกล่องจาก 100 แถวนั้น
 * ทำให้ Stat cards / กราฟสถานะ / x/y tasks / Team Workload นับไม่ครบเมื่อมี task เกิน 100
 *
 * ที่นี่ดึง task "ทั้งหมด" แต่เลือกเฉพาะคอลัมน์ที่ใช้คำนวณ (ไม่ดึง description ฯลฯ)
 * เหตุที่ไม่ใช้ groupBy ใน DB ตรง ๆ: ขอบเขตแผนกต้องดู assignee_id ที่เก็บแบบ comma-separated
 * และกฎ overdue (เลย 09:00 ของวันถัดไป) อยู่ฝั่งโค้ด — จึงนับด้วย pure helper ใน utils/dashboardStats
 */
const DASHBOARD_TASK_SELECT = {
  id: true,
  project_id: true,
  task_name: true,
  assignee_id: true,
  status: true,
  due_date: true,
  update_date: true,
  parent_task_id: true,
  percent_complete: true,
  custom_data: true,
  created_at: true,
} as const;

const fetchDashboardTaskRowsFromDB = unstable_cache(
  async () => {
    const { prisma } = await import("@/lib/prisma");
    return prisma.task.findMany({ select: DASHBOARD_TASK_SELECT, orderBy: { created_at: "desc" } });
  },
  ["dashboard-task-rows"],
  { revalidate: 30, tags: ["tasks"] }
);

/** task ทุกแถว (คอลัมน์เท่าที่ Dashboard ใช้) เรียงใหม่สุดก่อน — ไม่มี limit */
export async function fetchDashboardTaskRows(): Promise<TaskData[]> {
  try {
    if (IS_TEST_MODE) {
      const { fetchRecentTasks } = await import("@/services/serverApi");
      return fetchRecentTasks();
    }
    return (await fetchDashboardTaskRowsFromDB()) as unknown as TaskData[];
  } catch (error) {
    console.error("DB Error (Dashboard tasks):", error);
    return [];
  }
}

export interface DashboardTaskInput {
  rows: TaskData[];
  /** ผู้ใช้ทั้งหมด (ใช้แปลง id → ชื่อ/อีเมล) */
  allUsers: UserData[];
  /** ผู้ใช้ที่แสดงใน Team Workload (ทั้งองค์กร หรือเฉพาะแผนก) */
  visibleUsers: UserData[];
  /** โปรเจกต์ที่ผู้ใช้เห็นได้ */
  projects: ProjectData[];
  /** ขอบเขตแผนกของผู้ดู (myDepartmentScope: แผนก + หน่วยย่อย, ตัวเล็ก) — ว่าง/ไม่ส่ง = เห็นทั้งหมด */
  scopeDepartments?: ReadonlySet<string>;
}

export interface DashboardTaskData {
  /** task ทั้งหมดในขอบเขต (เติมชื่อ assignee / project_code แล้ว) */
  tasks: TaskData[];
  stats: DashboardTaskStats;
}

function projectLabel(p: ProjectData): string {
  const code = p.project_code && p.project_code !== "NONE" ? p.project_code : "";
  const name = p.project_name || "";
  if (code && name) return `${code} - ${name}`;
  return name || code || String(p.id);
}

/** เติมข้อมูลแสดงผล + จำกัดขอบเขตแผนก + คำนวณตัวเลขทุกกล่อง */
export function buildDashboardTaskData(input: DashboardTaskInput): DashboardTaskData {
  const idToEmail: Record<string, string> = {};
  const idToName: Record<string, string> = {};
  for (const u of input.allUsers) {
    if (!u.id) continue;
    idToEmail[u.id] = (u.email || "").toLowerCase();
    idToName[u.id] = u.name_en || u.name_th || u.email || "";
  }

  const idToProject: Record<string, string> = {};
  for (const p of input.projects) {
    if (p.id) idToProject[p.id] = projectLabel(p);
  }

  let tasks: TaskData[] = input.rows.map(task => {
    const ids = parseAssigneeIds(task.assignee_id || task.assignee);
    const names = ids.map(id => idToName[id] || "").filter(Boolean);
    const emails = ids.map(id => idToEmail[id] || "").filter(Boolean);
    return {
      ...task,
      assignee: names.length > 0 ? names.join(", ") : task.assignee,
      owner_email: emails.join(", "),
      project_code: task.project_id ? idToProject[task.project_id] || task.project_id : "",
    };
  });

  if (input.scopeDepartments && input.scopeDepartments.size > 0) {
    const scope = input.scopeDepartments;
    // โปรเจกต์ของแผนก: ค่า department เดิมอาจคั่นด้วยจุลภาคหลายแผนก
    const inScope = (raw: string | null | undefined) =>
      String(raw || "").split(",").some((d) => scope.has(d.trim().toLowerCase()));
    tasks = scopeTasksToDepartment(tasks, {
      // นับเป็นผู้ใช้จริงเฉพาะคนที่มีอีเมล (ตรงกับกฎเดิมที่เทียบผ่านอีเมล)
      knownUserIds: new Set(Object.keys(idToEmail).filter(id => idToEmail[id])),
      deptUserIds: new Set(input.visibleUsers.filter(u => u.email).map(u => u.id).filter((id): id is string => !!id)),
      deptProjectIds: new Set(input.projects.filter(p => inScope(p.department)).map(p => String(p.id))),
    });
  }

  return { tasks, stats: buildDashboardTaskStats(tasks, input.visibleUsers) };
}
