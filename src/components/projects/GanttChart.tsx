"use client"

import { isAdminRole } from "@/lib/roles";
import React, { useState, useMemo } from 'react'
import { Gantt, Task, ViewMode } from 'gantt-task-react'
import "gantt-task-react/dist/index.css"
import { AlertCircle, Clock, FileSpreadsheet, FileText, Loader2, Lightbulb, Mail, ChevronDown, ChevronRight, Trash2 } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { updateTaskDates, updateTaskStatus, reorderTasks } from '@/services/api'
import { computeReorder } from '@/utils/reorder'
import { showToast } from '@/utils/toast'

import { TaskData, ProjectData, UserData } from '@/interfaces'
import { getEffectiveStartDate, getEffectiveEndDate, formatDateYYYYMMDD, normalizeGanttDates } from '@/utils/date'
import { exportToExcel, exportToPDF } from '@/utils/export'
import { calculateTaskProgress, getStatusColor, isTaskOverdue } from '@/utils/status'
import { generateGanttTasks } from '@/utils/gantt'
import { isBaselineRowId, withBaselineRows } from '@/utils/ganttBaseline'
import { withDependencyLinks } from '@/utils/ganttDependencies'
import { useTaskDependencies } from '@/hooks/useTaskDependencies'
import { useCascadePrompt } from '@/components/dependencies/useCascadePrompt'
import { useSession } from 'next-auth/react'
import { useGanttScrollSync } from '@/hooks/useGanttScrollSync'
import { GanttTooltip } from './GanttTooltip'
import { GanttTaskListHeader } from './GanttTaskListHeader'
import { GanttTaskListTable } from './GanttTaskListTable'
import { EmailUpdateModal } from './EmailUpdateModal'
import { EditTaskModal } from './EditTaskModal'
import { useEscapeToClose } from '@/hooks/useEscapeToClose'
import { DeleteTaskModal } from './DeleteTaskModal'
import { Button } from '@/components/ui/button'
import { DateInput } from "@/components/ui/DateInput";

interface GanttChartProps {
  tasks: TaskData[];
  project: ProjectData;
  users?: UserData[];
}

export function GanttChart({ tasks, project, users = [] }: GanttChartProps) {
  const [view, setView] = useState<ViewMode>(ViewMode.Month);
  const [selectedTask, setSelectedTask] = useState<Task | null>(null);
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [dragOverTaskId, setDragOverTaskId] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [expandedParents, setExpandedParents] = useState<Set<string>>(new Set());
  // เฟส 5: แสดงแท่ง baseline สีเทาใต้แต่ละงาน (ระหว่างเปิด ปิดการลากเรียงลำดับ)
  const [showBaseline, setShowBaseline] = useState(false);
  // เฟส 6: ลูกศรความสัมพันธ์ระหว่างงาน + ถามเลื่อนงานที่รอหลังเปลี่ยนวัน
  const [showLinks, setShowLinks] = useState(true);
  const deps = useTaskDependencies(project?.id || project?.project_code);
  const cascade = useCascadePrompt();
  const [isEmailModalOpen, setIsEmailModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  // Escape ปิดหน้าต่าง Task Details (ส่วน Edit Task มี hook ของตัวเอง)
  useEscapeToClose(!!selectedTask && !isEditModalOpen && !cascade.open, () => setSelectedTask(null));
  const [taskToDelete, setTaskToDelete] = useState<{ id: string; name: string } | null>(null);
  const router = useRouter();
  const { data: session } = useSession();

  const currentUserRole = session?.role_system?.toLowerCase() || '';
  const currentUserPosition = session?.position?.toLowerCase() || '';
  // ปุ่มลบ: ใช้สิทธิ์ที่ server คำนวณ (can_delete) — กติกาเดียวกับ DELETE /api/tasks/[id]
  // ถ้า server ไม่ได้ส่งมา (หน้าที่ยังไม่คำนวณ) ใช้เงื่อนไขเดิม
  const isAdminOrManager = isAdminRole(currentUserRole) || currentUserPosition.includes('md') || project?.manager_id === session?.id;
  const selectedTaskData = selectedTask ? tasks.find((x) => x.id === selectedTask.id) : undefined;
  const canDeleteSelected =
    typeof selectedTaskData?.can_delete === "boolean" ? selectedTaskData.can_delete : isAdminOrManager;

  const toggleExpand = (taskId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setExpandedParents(prev => {
      const next = new Set(prev);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  };

  // Map of task_id -> original TaskData for use in callbacks
  const taskDataMap = useMemo(() => {
    const map = new Map<string, TaskData>();
    tasks.forEach(t => { if (t.id) map.set(t.id, t); });
    return map;
  }, [tasks]);

  const hasBaseline = (project?.baseline_version || 0) > 0;
  const baselineOn = showBaseline && hasBaseline;
  const ganttTasks: Task[] = useMemo(() => {
    const items = withDependencyLinks(generateGanttTasks(tasks, expandedParents, taskDataMap, false), deps.dependencies, deps.conflicts, showLinks);
    return baselineOn ? withBaselineRows(items, taskDataMap) : items;
  }, [tasks, expandedParents, taskDataMap, baselineOn, deps.dependencies, deps.conflicts, showLinks]);

  const fullGanttTasks: Task[] = useMemo(() => {
    return generateGanttTasks(tasks, expandedParents, taskDataMap, true);
  }, [tasks, expandedParents, taskDataMap]);

  // Local state for optimistic UI updates
  const [localTasks, setLocalTasks] = useState<Task[]>([]);
  React.useEffect(() => {
    setLocalTasks(ganttTasks);
  }, [ganttTasks]);

  // Responsive list width + container width for auto column-width calc
  const [listWidth, setListWidth] = useState("300px");
  const [containerWidth, setContainerWidth] = useState(typeof window !== 'undefined' ? window.innerWidth - 80 : 1200);
  const ganttContainerRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth < 640) setListWidth("130px");
      else if (window.innerWidth < 768) setListWidth("200px");
      else setListWidth("300px");
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Track container width via ResizeObserver (fires on mount + any resize)
  React.useEffect(() => {
    const el = ganttContainerRef.current;
    if (!el) return;
    // กัน resize loop: ความกว้างคอลัมน์เปลี่ยน → scrollbar โผล่/หาย → ความกว้าง container เปลี่ยน → วนซ้ำ
    // ทำให้ Gantt re-render ตลอดเวลา (dialog เลื่อนกลับบนเอง, คลิกพลาด)
    // จึงอัปเดตเฉพาะเมื่อเปลี่ยนมากกว่าความกว้าง scrollbar และรวมไว้ใน frame เดียว
    const MIN_DELTA_PX = 24;
    let frame = 0;
    const ro = new ResizeObserver(entries => {
      const width = Math.round(entries[entries.length - 1].contentRect.width);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        setContainerWidth(prev => (Math.abs(prev - width) < MIN_DELTA_PX ? prev : width));
      });
    });
    ro.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
    };
  }, []);


  // â”€â”€ Auto column width: scale chart to fill container width â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const autoColumnWidth = useMemo(() => {
    const validTasks = localTasks;
    if (validTasks.length === 0) {
      return view === ViewMode.Month ? 150 : view === ViewMode.Week ? 100 : 60;
    }

    // Find total span of the project in the current view unit
    let minDate = new Date(validTasks[0].start);
    let maxDate = new Date(validTasks[0].end);
    validTasks.forEach(t => {
      if (t.start < minDate) minDate = new Date(t.start);
      if (t.end > maxDate) maxDate = new Date(t.end);
    });

    const listPx = parseInt(listWidth) || 300;
    const availW = Math.max(containerWidth - listPx - 24, 200); // 24px for scrollbar

    let unitCount: number;
    if (view === ViewMode.Month) {
      // Count months between min and max (+1 padding on each side)
      const months =
        (maxDate.getFullYear() - minDate.getFullYear()) * 12 +
        (maxDate.getMonth() - minDate.getMonth()) + 3; // +3 for padding
      unitCount = Math.max(months, 1);
    } else if (view === ViewMode.Week) {
      const days = Math.ceil((maxDate.getTime() - minDate.getTime()) / (1000 * 60 * 60 * 24));
      unitCount = Math.max(Math.ceil(days / 7) + 2, 1);
    } else {
      const days = Math.ceil((maxDate.getTime() - minDate.getTime()) / (1000 * 60 * 60 * 24));
      unitCount = Math.max(days + 6, 1);
    }

    const computed = Math.floor(availW / unitCount);

    // Clamp: min readable size, max so short plans don't look absurd
    if (view === ViewMode.Month) return Math.max(computed, 150);
    if (view === ViewMode.Week) return Math.max(computed, 100);
    return Math.max(computed, 60);
  }, [localTasks, view, containerWidth, listWidth]);


  const handleDateChange = async (task: Task) => {
    if (!task || isBaselineRowId(task.id)) return;

    // Optimistic UI update
    setLocalTasks(prev => prev.map(t => (t.id === task.id ? task : t)));

    const startStr = formatDateYYYYMMDD(task.start);
    const endStr = formatDateYYYYMMDD(task.end);
    try {
      await updateTaskDates({
        task_id: task.id,
        start_date: startStr,
        due_date: endStr,
      });
      showToast.success('Dates updated');
      await cascade.offer(task.id, startStr, endStr);
      deps.reload();
      router.refresh();
    } catch (err) {
      console.error(err);
      showToast.error('Failed to save dates');
    }
  };

  const handleModalDateChange = async (id: string, field: 'start_date' | 'due_date' | 'update_date', val: string) => {
    try {
      await updateTaskDates({
        task_id: id,
        [field]: val || '',
      });
      showToast.success('Date updated');
      const data = taskDataMap.get(id);
      if (data && (field === 'start_date' || field === 'due_date')) {
        await cascade.offer(id, field === 'start_date' ? val : (data.start_date || ''), field === 'due_date' ? val : (data.due_date || ''));
        deps.reload();
      }

      setSelectedTask(prev => {
        if (!prev) return prev;
        const mappedField = field === 'start_date' ? 'actualStartDate'
          : field === 'due_date' ? 'actualDueDate'
            : 'actualEndDate';
        return {
          ...prev,
          [mappedField]: val
        };
      });

      router.refresh();
    } catch (err) {
      console.error(err);
      showToast.error('Failed to update date');
    }
  };

  const handleProgressChange = async (task: Task) => {
    if (!task || isBaselineRowId(task.id)) return;

    // Optimistic UI update
    setLocalTasks(prev => prev.map(t => (t.id === task.id ? task : t)));

    try {
      await updateTaskDates({
        task_id: task.id,
        percent_complete: task.progress,
      });
      showToast.success(`Progress updated to ${task.progress}%`);
      router.refresh();
    } catch (err) {
      console.error(err);
      showToast.error('Failed to save progress');
    }
  };



  const handleStatusChange = async (taskId: string, newStatus: string, taskName: string) => {
    try {
      await updateTaskStatus({ task_id: taskId, new_status: newStatus, task_name: taskName });
      showToast.success('Status updated successfully');
      if (selectedTask && selectedTask.id === taskId) {
        setSelectedTask(prev => prev ? { ...prev, originalStatus: newStatus } as any : null);
      }
      router.refresh();
    } catch (error) {
      console.error(error);
      const msg = (error as { response?: { data?: { message?: string } } })?.response?.data?.message;
      showToast.error(msg || 'Failed to update status');
    }
  };

  const handleDeleteTask = (taskId: string, taskName: string) => {
    setTaskToDelete({ id: taskId, name: taskName });
  };


  type ExtendedTask = Task & { originalStatus?: string; isOverdue?: boolean; isCancelled?: boolean; duration?: number; assignee?: string; task_order?: string; priority?: string; };

  const handleDragStart = (e: React.DragEvent, id: string) => {
    setDraggedTaskId(id);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e: React.DragEvent, id: string) => {
    e.preventDefault();
    if (id !== draggedTaskId) {
      setDragOverTaskId(id);
    }
  };

  const handleDrop = async (e: React.DragEvent, targetId: string) => {
    e.preventDefault();
    setDragOverTaskId(null);
    const dragged = draggedTaskId;
    setDraggedTaskId(null);
    if (!dragged || dragged === targetId) return;

    // คำนวณลำดับใหม่แบบไม่แก้ props (ดู src/utils/reorder.ts)
    const result = computeReorder(tasks, dragged, targetId);
    if (!result.ok) {
      if (result.reason === "different-parent") {
        showToast.error("You can only reorder within the same level (tasks with tasks, subtasks within the same parent)");
      }
      return;
    }
    if (result.updates.length === 0) return;

    // แสดงลำดับใหม่ทันที: ต้องสร้าง array ใหม่ (เดิม prev.sort() คืน reference เดิม React จึงไม่ render)
    const previous = localTasks;
    setLocalTasks(prev =>
      [...prev].sort((a, b) => {
        const oa = result.orderMap.get(a.id) || (a as ExtendedTask).task_order || '';
        const ob = result.orderMap.get(b.id) || (b as ExtendedTask).task_order || '';
        return oa.localeCompare(ob, undefined, { numeric: true, sensitivity: 'base' });
      })
    );

    try {
      await reorderTasks(result.updates);
      showToast.success('Order saved');
      router.refresh();
    } catch (err) {
      console.error(err);
      setLocalTasks(previous); // บันทึกไม่สำเร็จ → คืนลำดับเดิม
      showToast.error('Could not save the order');
    }
  };



  const handleTaskClick = (task: Task) => {
    if (isBaselineRowId(task.id)) return;
    setSelectedTask(task);
  };



  // Touch scroll support for mobile via Native Browser Scrolling
  const wrapperRef = React.useRef<HTMLDivElement>(null);
  useGanttScrollSync(wrapperRef, ganttTasks, view);

  const handleExportPDF = async () => {
    try {
      setIsExporting(true);
      await new Promise(resolve => setTimeout(resolve, 100)); // allow UI to update
      const exporterName = session?.user?.name || (session?.user as any)?.name_en || session?.user?.email || 'Unknown User';
      await exportToPDF(fullGanttTasks, tasks, project, exporterName);
      showToast.success('PDF exported successfully');
    } catch (error) {
      console.error(error);
      showToast.error('Failed to export PDF');
    } finally {
      setIsExporting(false);
    }
  };

  if (localTasks.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center text-slate-500">
        <AlertCircle className="w-12 h-12 mb-4 text-slate-300" />
        <h3 className="text-lg font-medium text-slate-900">No timeline data available</h3>
        <p className="mt-1">We couldn&apos;t find any tasks with valid dates for this project.</p>
      </div>
    );
  }

  return (
    <div className="w-full pb-4 relative">
      <div className="flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-3 mb-4">
        <div className="flex items-center gap-2 w-full sm:w-auto">
          {/* Actions moved to top bar */}
        </div>
        <div className="flex items-center gap-2 w-full sm:w-auto">
        {deps.dependencies.length > 0 && (
          <label className="flex items-center gap-1.5 text-sm text-slate-600 whitespace-nowrap cursor-pointer select-none" title="Show arrows between linked tasks">
            <input
              type="checkbox"
              checked={showLinks}
              onChange={(e) => setShowLinks(e.target.checked)}
              className="h-4 w-4 accent-emerald-600"
            />
            Links
          </label>
        )}
        {hasBaseline && (
          <label className="flex items-center gap-1.5 text-sm text-slate-600 whitespace-nowrap cursor-pointer select-none" title="Show the baseline under each task (reordering is paused)">
            <input
              type="checkbox"
              checked={showBaseline}
              onChange={(e) => setShowBaseline(e.target.checked)}
              className="h-4 w-4 accent-emerald-600"
            />
            Baseline
          </label>
        )}
        <select
          className="text-sm border border-slate-200 rounded-md px-3 py-1.5 bg-white text-slate-700 shadow-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/20 w-full sm:w-auto"
          value={view}
          onChange={(e) => setView(e.target.value as ViewMode)}
        >
          <option value={ViewMode.Day}>Day</option>
          <option value={ViewMode.Week}>Week</option>
          <option value={ViewMode.Month}>Month</option>
        </select>
        </div>
      </div>
      
      <style>{`
        .hide-scrollbar::-webkit-scrollbar {
          display: none;
        }
      `}</style>
      
      <div ref={wrapperRef} className="bg-white p-2 rounded-lg border border-slate-100 gantt-native-scroll-wrapper">

        <div ref={ganttContainerRef} className="bg-white rounded-lg shadow border border-slate-200 overflow-hidden min-h-[400px] pb-10">
          <Gantt
            key={`${view}-${Math.floor(autoColumnWidth / 10)}`} // force re-render if width changes significantly
            tasks={localTasks}
            viewMode={view}
            preStepsCount={1}
            listCellWidth={listWidth}
            columnWidth={autoColumnWidth}
            rowHeight={38}
            barCornerRadius={4}
            fontFamily="inherit"
            fontSize="13px"
            TaskListHeader={GanttTaskListHeader}
            TaskListTable={(props) => (
              <GanttTaskListTable
                {...props}
                tasks={props.tasks as any[]}
                dragOverTaskId={dragOverTaskId}
                draggedTaskId={draggedTaskId}
                expandedParents={expandedParents}
                taskDataMap={taskDataMap}
                onDragStart={handleDragStart}
                onDragOver={handleDragOver}
                onDrop={handleDrop}
                onDragEnd={() => { setDraggedTaskId(null); setDragOverTaskId(null); }}
                reorderDisabled={baselineOn}
                onTaskDoubleClick={(t) => {
                  if (isBaselineRowId(t.id)) return;
                  const origTask = localTasks.find(x => x.id === t.id);
                  if (origTask) setSelectedTask(origTask);
                }}
                onTaskClick={(t) => handleTaskClick(t as Task)}
                onToggleExpand={toggleExpand}
                onStatusChange={handleStatusChange}
              />
            )}
            TooltipContent={GanttTooltip}
            onDoubleClick={handleTaskClick}
            onDateChange={handleDateChange}
            onProgressChange={handleProgressChange}
          />
        </div>

        {/* Legend */}
        <div className="flex flex-wrap gap-x-4 gap-y-2 mt-4 px-2 text-xs text-slate-500">
          <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-indigo-500 inline-block"></span>To Do</span>
          <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-blue-500 inline-block"></span>In Progress</span>
          <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-emerald-500 inline-block"></span>Done</span>
          <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-amber-500 inline-block"></span>On Hold</span>
          <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-red-500 inline-block"></span>Overdue</span>
          <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-slate-400 inline-block"></span>Cancelled</span>
          {baselineOn && <span className="flex items-center gap-1.5"><span className="w-3 h-1.5 rounded-sm bg-slate-300 inline-block"></span>Baseline</span>}
          {deps.conflicts.length > 0 && <span className="flex items-center gap-1.5 text-rose-600" data-testid="gantt-conflicts"><span className="w-3 h-3 rounded-sm bg-rose-200 inline-block"></span>Starts before its linked task allows ({deps.conflicts.length})</span>}
          <span className="flex items-center gap-1.5 ml-auto text-slate-400 italic"><Lightbulb className="w-3.5 h-3.5" /> Drag a bar to move dates &bull; drag its right edge to extend</span>
        </div>
      </div>

      {selectedTask && !isEditModalOpen && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm animate-in fade-in duration-200" onClick={() => setSelectedTask(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md flex flex-col animate-in zoom-in-95 duration-200 overflow-hidden" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 bg-slate-50/50">
              <h3 className="text-lg font-semibold text-slate-800">Task Details</h3>
              <div className="flex gap-2 items-center">
                {canDeleteSelected && (
                  <button 
                    onClick={() => {
                      setSelectedTask(null);
                      handleDeleteTask(selectedTask.id, selectedTask.name);
                    }}
                    className="p-1.5 text-red-400 hover:text-red-600 hover:bg-red-50 rounded transition-colors"
                    title="Delete Task"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
                <Button variant="outline" size="sm" onClick={() => setIsEditModalOpen(true)}>
                  Full Edit
                </Button>
                <button onClick={() => setSelectedTask(null)} className="text-slate-400 hover:text-slate-600 p-1 rounded-full hover:bg-slate-100 ml-1">
                  <AlertCircle className="w-5 h-5 hidden" />
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12"></path></svg>
                </button>
              </div>
            </div>
            <div className="p-5 space-y-4">
              <div>
                <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1 block">Task Name</label>
                <div className="text-slate-900 font-medium">{selectedTask.name}</div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1 block">Start Date</label>
                  <DateInput
                    className="w-full text-sm rounded-md border border-slate-200 outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 h-9 px-3"
                    value={formatDateYYYYMMDD((selectedTask as any).actualStartDate)}
                    onChange={(e) => handleModalDateChange(selectedTask.id, 'start_date', e.target.value)}
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1 block">Due Date</label>
                  <DateInput
                    className="w-full text-sm rounded-md border border-slate-200 outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 h-9 px-3"
                    value={formatDateYYYYMMDD((selectedTask as any).actualDueDate)}
                    onChange={(e) => handleModalDateChange(selectedTask.id, 'due_date', e.target.value)}
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1 block">Status</label>
                  <select
                    className={`w-full text-sm rounded-md border outline-none cursor-pointer h-9 px-3 font-medium ${(() => {
                      const s = ((selectedTask as any).originalStatus || '').toLowerCase();
                      if (s.includes('cancel')) return 'bg-slate-100 border-slate-300 text-slate-500';
                      if (s.includes('done') || s.includes('complete')) return 'bg-emerald-50 border-emerald-300 text-emerald-700';
                      if (s.includes('progress') || s.includes('doing')) return 'bg-blue-50 border-blue-300 text-blue-700';
                      if (s.includes('review')) return 'bg-purple-50 border-purple-300 text-purple-700';
                      if (s.includes('hold')) return 'bg-amber-50 border-amber-300 text-amber-700';
                      if ((selectedTask as any).isOverdue) return 'bg-red-50 border-red-200 text-red-700';
                      return 'bg-slate-50 border-slate-200 text-slate-700';
                    })()}`}
                    value={(selectedTask as any).originalStatus}
                    disabled={selectedTask.type === 'project'}
                    title={selectedTask.type === 'project' ? 'A parent task\'s status comes from its subtasks' : undefined}
                    onChange={(e) => handleStatusChange(selectedTask.id, e.target.value, selectedTask.name)}
                  >
                    <option value="To Do">To Do</option>
                    <option value="In Progress">In Progress</option>
                    <option value="Review">Review</option>
                    <option value="Done">Done</option>
                    <option value="On Hold">On Hold</option>
                    <option value="Cancel">Cancel</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1 block">Update Date (Actual)</label>
                  <div className="w-full text-sm rounded-md border border-slate-200 bg-slate-50 text-slate-500 h-9 px-3 flex items-center">
                    {(selectedTask as any).actualUpdateDate ? new Date((selectedTask as any).actualUpdateDate).toLocaleDateString('en-GB') : '-'}
                  </div>
                </div>
              </div>

              {(selectedTask as Task & { assignee?: string }).assignee && (
                <div>
                  <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1 block">Assignees</label>
                  <div className="flex flex-wrap gap-2">
                    {((selectedTask as Task & { assignee?: string }).assignee || '').split(',').map((name, i) => {
                      const trimmedName = name.trim();
                      if (!trimmedName) return null;
                      return (
                        <div key={i} className="text-sm text-emerald-700 bg-emerald-50 px-2 py-1 rounded inline-block border border-emerald-100">
                          {trimmedName}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {(selectedTask as Task & { description?: string }).description && (
                <div>
                  <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1 block">Description</label>
                  <div className="text-sm text-slate-600 whitespace-pre-wrap bg-slate-50 p-3 rounded-lg border border-slate-100 max-h-60 overflow-y-auto">
                    {(selectedTask as Task & { description?: string }).description}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {selectedTask && (
        <EditTaskModal
          isOpen={isEditModalOpen}
          onClose={() => {
            setIsEditModalOpen(false);
            setSelectedTask(null);
          }}
          onSaved={() => {
            router.refresh();
            deps.reload();
            setIsEditModalOpen(false);
            setSelectedTask(null);
          }}
          users={users}
          projectId={project.id as string || project.project_code || ""}
          task={tasks.find(x => x.id === selectedTask.id) || selectedTask as any}
          tasks={tasks}
        />
      )}

      {taskToDelete && (
        <DeleteTaskModal
          isOpen={!!taskToDelete}
          taskId={taskToDelete.id}
          taskName={taskToDelete.name}
          onClose={() => setTaskToDelete(null)}
          onSuccess={() => {
            setTaskToDelete(null);
            router.refresh();
          }}
        />
      )}
      {cascade.node}
    </div>
  )
}
