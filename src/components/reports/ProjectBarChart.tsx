'use client';
import { startNavProgress } from "@/components/layout/NavigationProgress";

import { useRouter } from 'next/navigation';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import { STATUS_TOKENS } from '@/constants/statusTokens';

/** เสร็จแต่ช้า: แดงอ่อน (หมวดรายงาน ไม่ใช่สถานะ — แยกจาก Overdue ที่แดงเข้ม) */
const COMPLETED_LATE_HEX = '#f87171';

interface ChartProps {
  data: { id?: string; name: string; completed: number; completedLate: number; overdue: number; inProgress: number; hold: number; todo: number }[];
}

export function ProjectBarChart({ data }: ChartProps) {
  const router = useRouter();

  const handleBarClick = (data: any) => {
    const projectId = data?.payload?.id || data?.id;
    if (projectId) {
      startNavProgress();
      router.push(`/projects/${projectId}`);
    }
  };

  if (!data || data.length === 0) {
    return (
      <div className="flex items-center justify-center h-full text-slate-400 text-sm">
        No project data available
      </div>
    );
  }

  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart
        data={data}
        margin={{
          top: 5,
          right: 30,
          left: -20,
          bottom: 5,
        }}
      >
        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
        <XAxis 
          dataKey="name" 
          axisLine={false} 
          tickLine={false} 
          interval={0}
          tick={{ fontSize: 10, fill: '#64748b' }} 
        />
        <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#64748b' }} />
        <Tooltip 
          cursor={{ fill: '#f8fafc' }}
          contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }}
        />
        <Legend wrapperStyle={{ paddingTop: '20px' }} iconType="circle" />
        <Bar dataKey="completed" name="Completed (On Time)" stackId="a" fill={STATUS_TOKENS.done.hex} radius={[0, 0, 0, 0]} onClick={handleBarClick} style={{ cursor: 'pointer' }} />
        <Bar dataKey="completedLate" name="Completed (Late)" stackId="a" fill={COMPLETED_LATE_HEX} onClick={handleBarClick} style={{ cursor: 'pointer' }} />
        <Bar dataKey="inProgress" name="In Progress" stackId="a" fill={STATUS_TOKENS.in_progress.hex} onClick={handleBarClick} style={{ cursor: 'pointer' }} />
        <Bar dataKey="hold" name="On Hold" stackId="a" fill={STATUS_TOKENS.on_hold.hex} onClick={handleBarClick} style={{ cursor: 'pointer' }} />
        <Bar dataKey="todo" name="To Do" stackId="a" fill={STATUS_TOKENS.todo.hex} onClick={handleBarClick} style={{ cursor: 'pointer' }} />
        <Bar dataKey="overdue" name="Overdue" stackId="a" fill={STATUS_TOKENS.overdue.hex} radius={[4, 4, 0, 0]} onClick={handleBarClick} style={{ cursor: 'pointer' }} />
      </BarChart>
    </ResponsiveContainer>
  );
}
