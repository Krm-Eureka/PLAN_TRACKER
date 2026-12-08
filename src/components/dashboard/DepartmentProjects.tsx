import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Briefcase, ArrowRight } from "lucide-react"
import { ProjectData } from "@/interfaces"
import Link from "next/link"
import { isProjectOverdue } from '@/utils/status'
import { isDoneStatus, isCancelStatus } from '@/constants/status'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { ProjectTaskSummary } from '@/utils/dashboardStats'

interface DepartmentProjectsProps {
  projects: ProjectData[];
  /** สรุป task ต่อโปรเจกต์ (นับจาก task ทั้งหมดในขอบเขต) */
  taskSummary: Record<string, ProjectTaskSummary>;
}

export function DepartmentProjects({ projects, taskSummary }: DepartmentProjectsProps) {
  // Filter active projects and score them for sorting
  // Score: Overdue = +1000, Newest start date = higher score
  const activeProjects = projects
    // ยังไม่จบ = ไม่ใช่ Done / Cancelled (รวมค่าเก่า เช่น Completed, Closed, cancel ตัวเล็ก)
    .filter(p => !isDoneStatus(p.status) && !isCancelStatus(p.status) && !/clos/i.test(p.status || ''))
    .map(p => {
      const overdue = isProjectOverdue(p.status || '', p.end_date);
      let score = overdue ? 1000000000000 : 0;

      const updatedDateStr = p.updated_at || p.created_at || p.start_date;
      if (updatedDateStr) {
        score += new Date(updatedDateStr).getTime();
      }

      return { ...p, isOverdue: overdue, score };
    })
    .sort((a, b) => b.score - a.score) // Highest score first
    .slice(0, 5);

  return (
    <Card className="shadow-sm border-slate-200/60 flex flex-col h-fit">
      <CardHeader className="shrink-0 pb-3 border-b border-slate-100 flex flex-row items-center justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Briefcase className="w-5 h-5 text-indigo-500" />
            <CardTitle>Department Projects</CardTitle>
          </div>
          <CardDescription>Overview of active projects and progress.</CardDescription>
        </div>
        <Link
          href="/projects"
          className="hidden sm:flex items-center text-sm font-medium text-indigo-600 hover:text-indigo-700 hover:bg-indigo-50 px-3 py-1.5 rounded-md transition-colors"
        >
          View All <ArrowRight className="ml-1 w-4 h-4" />
        </Link>
      </CardHeader>
      <CardContent className="flex-1 overflow-y-auto pt-4">
        {activeProjects.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-32 text-slate-400">
            <p>No active projects</p>
          </div>
        ) : (
          <div className="space-y-6">
            {activeProjects.map((project) => {
              const summary = taskSummary[String(project.id)];
              const totalTasks = summary?.total ?? 0;
              const completedTasks = summary?.completed ?? 0;
              const progressPercentage = summary?.progress ?? 0;

              return (
                <div key={project.id} className="space-y-2">
                  <div className="flex justify-between items-start gap-2">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-0.5">
                        <Link href={`/projects/${project.id}`} className="font-semibold text-slate-800 hover:text-indigo-600 hover:underline">
                          {project.project_code}
                        </Link>
                        {project.isOverdue && progressPercentage < 100 && (
                          <StatusBadge statusKey="overdue" size="sm" />
                        )}
                      </div>
                      <p className="text-sm text-slate-600 line-clamp-2 leading-snug">
                        {project.project_name}
                      </p>
                    </div>
                    <div className="text-right shrink-0 pt-0.5">
                      <span className="text-sm font-medium text-slate-900">{progressPercentage}%</span>
                      <p className="text-[11px] text-slate-500">{completedTasks}/{totalTasks} tasks</p>
                    </div>
                  </div>
                  <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-indigo-500 rounded-full transition duration-500"
                      style={{ width: `${progressPercentage}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
