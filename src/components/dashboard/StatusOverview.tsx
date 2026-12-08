import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { PieChart } from "lucide-react"
import { TaskStatusBreakdown } from "@/utils/dashboardStats"
import { STATUS_TOKENS, TASK_CHART_ORDER, type StatusKey } from "@/constants/statusTokens"
import { StatusIcon } from "@/components/shared/StatusBadge"

interface StatusOverviewProps {
  /** ตัวเลขแยกสถานะ นับจาก task ทั้งหมดในขอบเขต (ไม่รวม Cancel) */
  breakdown: TaskStatusBreakdown;
  title?: string;
}

export function StatusOverview({ breakdown, title = "Team Tasks Status" }: StatusOverviewProps) {
  const { total, done, inProgress, hold, overdue, review, todo } = breakdown;

  if (total === 0) {
    return null;
  }

  // ลำดับ / ชื่อ / สี จากมาตรฐานกลาง (constants/statusTokens)
  const counts: Partial<Record<StatusKey, number>> = {
    done, in_progress: inProgress, review, todo, on_hold: hold, overdue,
  };
  const slices = TASK_CHART_ORDER
    .filter((k) => counts[k] !== undefined)
    .map((k) => ({ key: k, value: counts[k] ?? 0, token: STATUS_TOKENS[k] }));

  let currentPct = 0;
  const gradientParts: string[] = [];
  for (const sl of slices) {
    const pct = (sl.value / total) * 100;
    if (pct <= 0) continue;
    gradientParts.push(`${sl.token.hex} ${currentPct}% ${currentPct + pct}%`);
    currentPct += pct;
  }

  const conicGradient = gradientParts.length > 0
    ? `conic-gradient(${gradientParts.join(', ')})`
    : 'conic-gradient(#f1f5f9 0% 100%)';

  return (
    <Card className="shadow-sm border-slate-200/60 overflow-hidden">
      <CardHeader className="pb-2">
        <div className="flex items-center gap-2">
          <PieChart className="w-5 h-5 text-indigo-600" />
          <CardTitle className="text-lg">{title}</CardTitle>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col justify-center items-center pb-6 gap-6 pt-2">

        {/* Pie / Donut Chart */}
        <div className="relative w-36 h-36 sm:w-44 sm:h-44 rounded-full flex items-center justify-center shadow-inner" style={{ background: conicGradient }}>
          {/* Inner white circle for Donut effect */}
          <div className="absolute w-24 h-24 sm:w-32 sm:h-32 bg-white rounded-full shadow-sm flex flex-col items-center justify-center">
            <span className="text-3xl font-bold text-slate-800">{total}</span>
            <span className="text-xs text-slate-500 font-medium uppercase tracking-wider">Tasks</span>
          </div>
        </div>

        {/* Legend */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-y-3 gap-x-3 text-xs w-full">
          {slices.map((sl) => (
            <div key={sl.key} className={`flex flex-col gap-1 items-center px-2 py-1.5 rounded border ${sl.token.soft} ${sl.token.border}`}>
              <div className={`flex items-center gap-1.5 font-medium ${sl.token.text}`}>
                <StatusIcon statusKey={sl.key} className="h-3 w-3" />
                {sl.token.label}
              </div>
              <span className={`font-bold text-sm ${sl.token.text}`}>{sl.value}</span>
            </div>
          ))}
        </div>

      </CardContent>
    </Card>
  )
}
