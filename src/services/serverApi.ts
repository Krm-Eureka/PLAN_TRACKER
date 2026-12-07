import { PUBLIC_USER_SELECT } from "@/lib/publicUser";
import { UserData, TaskData, ProjectData } from '@/interfaces';
import { unstable_cache } from 'next/cache';

// Users
const fetchUsersFromDB = unstable_cache(
  async () => {
    const { prisma } = await import('@/lib/prisma');
    // ส่งให้หน้าเว็บ → เฉพาะฟิลด์สาธารณะ
    return prisma.user.findMany({ select: PUBLIC_USER_SELECT });
  },
  ['users-public'],
  { revalidate: 60, tags: ['users'] }
);

export async function fetchTeamWorkload(_accessToken?: string): Promise<UserData[]> {
  try {
    const users = await fetchUsersFromDB();
    return users as unknown as UserData[];
  } catch (error) {
    console.error("DB Error (Users):", error);
    return [];
  }
}

// Departments
const fetchDepartmentsFromDB = unstable_cache(
  async () => {
    const { prisma } = await import('@/lib/prisma');
    return prisma.department.findMany();
  },
  ['departments-all'],
  { revalidate: 300, tags: ['departments'] }
);

export const fetchDepartments = async (_accessToken?: string) => {
  try {
    const depts = await fetchDepartmentsFromDB();
    return depts.map((dept) => ({
      id: dept.id,
      name: dept.name,
      department_id: dept.department_id
    })).filter((dept: { id: string; name: string | null | undefined }) => dept.id && dept.name);
  } catch (error: any) {
    console.error("Failed to fetch Departments:", error.message || error);
    return [];
  }
};

// Tasks
const fetchTasksFromDB = unstable_cache(
  async () => {
    const { prisma } = await import('@/lib/prisma');
    return prisma.task.findMany({ orderBy: { created_at: 'desc' }, take: 100 });
  },
  ['tasks-recent'],
  { revalidate: 30, tags: ['tasks'] }
);

export async function fetchRecentTasks(_accessToken?: string): Promise<TaskData[]> {
  try {
    const tasks = await fetchTasksFromDB();
    return tasks as unknown as TaskData[];
  } catch (error) {
    console.error("DB Error (Tasks):", error);
    return [];
  }
}

// Projects
const fetchProjectsFromDB = unstable_cache(
  async () => {
    const { prisma } = await import('@/lib/prisma');
    return prisma.project.findMany({ orderBy: { created_at: 'desc' } });
  },
  ['projects-all'],
  { revalidate: 60, tags: ['projects'] }
);

export async function fetchProjects(_accessToken?: string): Promise<ProjectData[]> {
  try {
    const projects = await fetchProjectsFromDB();
    return projects as unknown as ProjectData[];
  } catch (error) {
    console.error("DB Error (Projects):", error);
    return [];
  }
}

// Plans
const fetchPlansFromDB = unstable_cache(
  async () => {
    const { prisma } = await import('@/lib/prisma');
    return prisma.plan.findMany({ orderBy: { created_at: 'desc' } });
  },
  ['plans-all'],
  { revalidate: 60, tags: ['plans'] }
);

export async function fetchPlans(_accessToken?: string): Promise<any[]> {
  try {
    return (await fetchPlansFromDB()) as any[];
  } catch (error) {
    console.error("DB Error (Plans):", error);
    return [];
  }
}

// Logs
