import React from 'react';
import { Task } from 'gantt-task-react';
import { formatDateDDMMYYYY } from '@/utils/date';
import { formatVarianceDays } from '@/utils/baseline';
import type { BaselineInfo } from '@/utils/ganttBaseline';
import type { DependencyInfo } from '@/utils/ganttDependencies';
import { DEPENDENCY_TYPE_LABEL } from '@/constants/taskDependencies';

interface GanttTooltipProps {
  task: Task;
  fontSize: string;
  fontFamily: string;
}

export const GanttTooltip: React.FC<GanttTooltipProps> = ({ task, fontSize, fontFamily }) => {
  const duration = (task as any).duration;
  // เฟส 5: มีข้อมูล baseline เมื่อเปิดสวิตช์ Baseline (ดู withBaselineRows)
  const baseline = (task as Task & Partial<BaselineInfo>).variance ? (task as Task & BaselineInfo) : null;
  // เฟส 6: งานที่ต้องรอ + จุดขัดกัน (ดู withDependencyLinks)
  const links = task as Task & Partial<DependencyInfo>;
  return (
    <div className="bg-white rounded shadow-md border border-slate-200 px-3 py-2 whitespace-nowrap pointer-events-none" style={{ fontSize: '11px', fontFamily, zIndex: 9999 }}>
      <div className="font-semibold text-slate-800 mb-0.5">{task.name}</div>
      <div className="text-slate-600">
        {task.start.toLocaleDateString('en-GB')} - {task.end.toLocaleDateString('en-GB')}
      </div>
      <div className="text-slate-600 mt-0.5 font-medium">
        Duration: {duration != null ? `${duration} day(s)` : '-'}
      </div>
      {links?.waitsOn?.length ? (
        <div className="text-slate-500 mt-1 border-t border-slate-100 pt-1">
          {links.waitsOn.map((w, i) => (
            <div key={i}>
              Waits on: {w.name} <span className="text-slate-400">({DEPENDENCY_TYPE_LABEL[w.type]}{w.lag_days ? `, ${w.lag_days > 0 ? '+' : ''}${w.lag_days} d` : ''})</span>
            </div>
          ))}
          {links.conflict && (
            <div className="font-medium text-rose-600">Starts too early — earliest {formatDateDDMMYYYY(links.conflict.earliest_start)}</div>
          )}
        </div>
      ) : null}
      {baseline && (
        <div className="text-slate-500 mt-1 border-t border-slate-100 pt-1">
          Baseline: {formatDateDDMMYYYY(baseline.baselineStart) || '—'} - {formatDateDDMMYYYY(baseline.baselineDue) || '—'}
          <span className={`ml-1 font-medium ${(baseline.variance.finishDays ?? 0) > 0 ? 'text-rose-600' : 'text-slate-600'}`}>
            (start {formatVarianceDays(baseline.variance.startDays)}, finish {formatVarianceDays(baseline.variance.finishDays)})
          </span>
        </div>
      )}
    </div>
  );
};
