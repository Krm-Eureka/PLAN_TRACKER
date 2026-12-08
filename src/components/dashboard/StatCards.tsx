import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { FolderKanban } from "lucide-react"
import { StatusIcon } from "@/components/shared/StatusBadge"
import { STATUS_TOKENS } from "@/constants/statusTokens"
import { StatCardsProps } from "@/interfaces"

export function StatCards({ taskStats, projects }: StatCardsProps) {
  const totalProjects = projects.length;
  const { inProgressTasks, completedTasks, overdueTasks } = taskStats;

  const stats = [
    { name: 'Total Projects', stat: totalProjects.toString(), icon: <FolderKanban className="h-4 w-4 text-slate-600" aria-hidden="true" />, bg: 'bg-slate-100' },
    { name: 'Tasks In Progress', stat: inProgressTasks.toString(), icon: <StatusIcon statusKey="in_progress" className={`h-4 w-4 ${STATUS_TOKENS.in_progress.text}`} />, bg: STATUS_TOKENS.in_progress.soft },
    { name: 'Overdue Tasks', stat: overdueTasks.toString(), icon: <StatusIcon statusKey="overdue" className={`h-4 w-4 ${STATUS_TOKENS.overdue.text}`} />, bg: STATUS_TOKENS.overdue.soft },
    { name: 'Completed Tasks', stat: completedTasks.toString(), icon: <StatusIcon statusKey="done" className={`h-4 w-4 ${STATUS_TOKENS.done.text}`} />, bg: STATUS_TOKENS.done.soft },
  ];

  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
      {stats.map((item) => (
        <Card key={item.name} className="overflow-hidden border-slate-200/60 shadow-sm transition hover:shadow-md hover:border-slate-300">
          <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
            <CardTitle className="text-sm font-medium text-slate-500">
              {item.name}
            </CardTitle>
            <div className={`p-2 rounded-lg ${item.bg}`}>
              {item.icon}
            </div>
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold text-slate-900">{item.stat}</div>
          </CardContent>
        </Card>
      ))}
    </div>
  )
}
