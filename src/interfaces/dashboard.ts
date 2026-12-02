import { TaskData } from './task';
import { ProjectData } from './project';
import { UserData } from './user';

export interface StatCardsProps {
  /** ตัวเลข task นับจาก task ทั้งหมดในขอบเขต (getTaskStats) */
  taskStats: { inProgressTasks: number; completedTasks: number; overdueTasks: number };
  projects: ProjectData[];
}

export interface RecentTasksProps {
  tasks: TaskData[];
  userEmail: string;
}

export interface TeamWorkloadProps {
  users: UserData[];
}
