import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  filterByDepartment,
  filterProjectsByDepartment,
  getProjectAccess,
  getRolePermissions,
  isActiveContext,
  myDepartmentScope,
  type SessionContext,
} from "@/lib/permissions";
import { assignedToUserWhere } from "@/lib/taskAssignees";

/** จำนวนผลลัพธ์ที่คืนต่อประเภท (กล่องค้นหาด้านบน) */
export const SEARCH_RESULT_LIMIT = 5;
const PROJECT_CANDIDATES = 30;
const TASK_CANDIDATES = 60;

export type SearchScope = {
  /** null = ไม่เห็นอะไรเลย (ไม่ต้อง query) */
  project: Prisma.ProjectWhereInput | null;
  task: Prisma.TaskWhereInput | null;
};

/**
 * เงื่อนไขสิทธิ์ใน DB (ใส่ใน where ก่อน take) — กฎเดียวกับ filterProjectsByDepartment / filterByDepartment:
 * - GLOBAL: ทั้งหมด
 * - โปรเจกต์: เฉพาะ id ที่ getProjectAccess อนุญาต
 * - task: มอบให้ฉัน · (DEPT) มอบให้คนในแผนก/หน่วยย่อย · ยังไม่มีผู้รับผิดชอบและอยู่ในโปรเจกต์ที่เห็น
 * เดิมดึง 30/60 แถวล่าสุดของทั้งระบบแล้วค่อยกรอง → คนที่เห็นน้อยค้นแล้วไม่เจอทั้งที่มีข้อมูล
 */
export async function searchScope(ctx: SessionContext): Promise<SearchScope> {
  if (!isActiveContext(ctx)) return { project: null, task: null };
  const perms = await getRolePermissions(ctx);
  if (perms.viewScope === "GLOBAL") return { project: {}, task: {} };

  const access = await getProjectAccess(ctx);
  const projectIds = access.all ? null : [...access.ids];
  const project: Prisma.ProjectWhereInput | null = access.all ? {} : projectIds!.length ? { id: { in: projectIds! } } : null;

  const taskOr: Prisma.TaskWhereInput[] = [];
  if (ctx.id) taskOr.push(assignedToUserWhere(ctx.id));
  if (perms.viewScope === "DEPT") {
    const scope = await myDepartmentScope(ctx);
    if (scope.size > 0) {
      const people = await prisma.user.findMany({ select: { id: true, department_id: true } });
      const ids = people.filter((u) => scope.has((u.department_id || "").toLowerCase())).map((u) => u.id);
      if (ids.length) taskOr.push({ assignees: { some: { user_id: { in: ids } } } });
    }
  }
  if (access.all) {
    taskOr.push({ OR: [{ assignee_id: null }, { assignee_id: "" }] });
  } else if (projectIds!.length) {
    taskOr.push({ AND: [{ OR: [{ assignee_id: null }, { assignee_id: "" }] }, { project_id: { in: projectIds! } }] });
  }

  return { project, task: taskOr.length ? { OR: taskOr } : null };
}

/** ค้นโปรเจกต์ + task ที่ผู้ใช้เห็นได้ (สูงสุดอย่างละ SEARCH_RESULT_LIMIT) */
export async function searchVisible(ctx: SessionContext, rawQuery: string) {
  const query = rawQuery.toLowerCase().trim();
  if (!query) return { projects: [], tasks: [] };

  const like = { contains: query, mode: "insensitive" as const };
  const scope = await searchScope(ctx);
  const [projectsData, tasksData] = await Promise.all([
    scope.project
      ? prisma.project.findMany({
          where: { AND: [scope.project, { OR: [{ project_name: like }, { project_code: like }, { client_name: like }, { status: like }] }] },
          orderBy: { created_at: "desc" },
          take: PROJECT_CANDIDATES,
        })
      : Promise.resolve([]),
    scope.task
      ? prisma.task.findMany({
          where: { AND: [scope.task, { OR: [{ task_name: like }, { description: like }, { status: like }] }] },
          orderBy: { created_at: "desc" },
          take: TASK_CANDIDATES,
        })
      : Promise.resolve([]),
  ]);

  // ตรวจซ้ำด้วยกฎเดิม (กันเงื่อนไขใน DB หลวมกว่ากฎจริง)
  const projects = (await filterProjectsByDepartment(ctx, projectsData)).slice(0, SEARCH_RESULT_LIMIT);
  const tasks = (
    await filterByDepartment(ctx, tasksData as unknown as Record<string, unknown>[], (t) =>
      String(t.assignee_id || t.assignee_name || "")
    )
  ).slice(0, SEARCH_RESULT_LIMIT);
  return { projects, tasks };
}
