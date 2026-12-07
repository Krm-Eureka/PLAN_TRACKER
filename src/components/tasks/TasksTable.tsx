"use client"
import { PhaseTagList } from "@/components/tasks/PhaseTags";
import { phaseTagsOf } from "@/constants/phaseTags";

import React, { useState } from "react"
import Link from "next/link"
import { TaskData } from "@/interfaces"
import { Badge } from "@/components/ui/badge"
import { getStatusColor, getStatusTextColor, calculateProjectProgress, standardizeStatus, isTaskOverdue } from "@/utils/status"
import { formatDateDDMMYYYY } from "@/utils/date"
import { Search, Calendar, ChevronLeft, ChevronRight, ChevronDown, FolderKanban, User, Users, ListFilter } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useRouter } from "next/navigation"
import { EditTaskModal } from "@/components/projects/EditTaskModal"
import { UserData } from "@/interfaces"
import { useSession } from "next-auth/react"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { formatAssigneeName } from "@/utils/string"
import { useUrlFilters } from "@/hooks/useUrlFilters"
import { useDebouncedText } from "@/hooks/useDebouncedText"
import { parseChoice } from "@/utils/urlFilters"
import { DependencyBadges } from "@/components/dependencies/DependencyBadges"

interface TasksTableProps {
  tasks: TaskData[]
  users?: UserData[]
  department?: string
}

const TASK_FILTER_KEYS = ["q", "status", "mine"] as const
const TASK_STATUS_FILTERS = ["open", "overdue", "all", "To Do", "In Progress", "Review", "Done", "Hold", "Cancel"] as const

const STATUS_FILTER_LABEL: Record<string, string> = {
  all: "All",
  open: "Not done",
  overdue: "Overdue",
  Hold: "On Hold",
  Cancel: "Cancelled",
}

export function TasksTable({ tasks, users = [], department }: TasksTableProps) {
  const router = useRouter()
  const { data: session } = useSession()
  // ตัวกรองอยู่ใน URL (?q= &status= &mine=1) — บันทึกเป็น Saved View / แชร์ลิงก์ได้; ค่าเริ่มต้นไม่ใส่ใน URL
  const [urlFilters, setUrlFilters] = useUrlFilters(TASK_FILTER_KEYS, { shallow: true })
  const statusFilter = parseChoice(urlFilters.status, TASK_STATUS_FILTERS, "open")
  const taskFilter: "all" | "me" = urlFilters.mine === "1" ? "me" : "all"
  const setStatusFilter = (v: string) => setUrlFilters({ status: v === "open" ? "" : v })
  const setTaskFilter = (v: "all" | "me") => setUrlFilters({ mine: v === "me" ? "1" : "" })
  const commitSearch = React.useCallback((q: string) => setUrlFilters({ q: q.trim() }), [setUrlFilters])
  const [searchInput, setSearchTerm] = useDebouncedText(urlFilters.q, commitSearch)
  const searchTerm = searchInput.trim()
  const [currentPage, setCurrentPage] = useState(1)
  const [itemsPerPage, setItemsPerPage] = useState<number | "">(20)

  const [groupByProject, setGroupByProject] = useState(true)
  const [collapsedProjects, setCollapsedProjects] = useState<Record<string, boolean>>({})

  const [selectedTask, setSelectedTask] = useState<TaskData | null>(null)
  const [isEditModalOpen, setIsEditModalOpen] = useState(false)

  // Groups start collapsed; while searching they open so matches are visible
  const isGroupCollapsed = (pKey: string) => !searchTerm && collapsedProjects[pKey] !== false;
  const toggleProjectCollapse = (pKey: string) => {
    setCollapsedProjects(prev => ({
      ...prev,
      [pKey]: !isGroupCollapsed(pKey)
    }));
  };

  // Filter tasks based on search term and dropdowns
  const myId = String(session?.id || "").toLowerCase()
  const myEmail = String(session?.user?.email || "").toLowerCase()
  const filteredTasks = tasks.filter(t => {
    // 1. งานของฉัน: เทียบ id / อีเมลแบบตรงตัวในรายชื่อผู้รับผิดชอบ
    //    (เดิมเทียบชื่อต้น/ชื่อเล่น/ส่วนหน้าอีเมลแบบ substring ทำให้เห็นงานของคนอื่นปนมา)
    if (taskFilter === "me") {
      const ids = String(t.assignee_id || "").toLowerCase().split(",").map(x => x.trim()).filter(Boolean)
      const emails = String((t as { assignee_email?: string }).assignee_email || "").toLowerCase().split(",").map(x => x.trim()).filter(Boolean)
      const isMine = (!!myId && ids.includes(myId)) || (!!myEmail && (ids.includes(myEmail) || emails.includes(myEmail)))
      if (!isMine) return false
    }

    // 2. สถานะ: เทียบสถานะมาตรฐาน (เดิมเทียบ substring)
    if (statusFilter !== "all") {
      const std = standardizeStatus(t.status || "")
      if (statusFilter === "open") {
        if (std === "Done" || std === "Cancel") return false
      } else if (statusFilter === "overdue") {
        if (!isTaskOverdue(t.status || "", t.due_date ? String(t.due_date) : undefined)) return false
      } else if (std !== statusFilter) {
        return false
      }
    }

    // 3. ค้นหา: ชื่องาน รหัส/ชื่อโปรเจกต์ ผู้รับผิดชอบ
    if (!searchTerm) return true
    const q = searchTerm.toLowerCase()
    return [t.task_name, t.project_code, t.project_name, t.assignee, t.assignee_name, ...phaseTagsOf((t as { custom_data?: unknown }).custom_data)]
      .some(v => String(v || "").toLowerCase().includes(q))
  })

  // Pagination logic
  const safeItemsPerPage = typeof itemsPerPage === 'number' && itemsPerPage > 0 ? itemsPerPage : filteredTasks.length || 1;
  const totalPages = Math.ceil(filteredTasks.length / safeItemsPerPage)
  const paginatedTasks = filteredTasks.slice(
    (currentPage - 1) * safeItemsPerPage,
    currentPage * safeItemsPerPage
  )

  // Group paginated tasks by project if enabled
  const groupedTasksList = React.useMemo(() => {
    const listToGroup = paginatedTasks;
    const groups: { projectKey: string; tasks: TaskData[] }[] = [];
    const map: Record<string, TaskData[]> = {};

    listToGroup.forEach(t => {
      const key = t.project_code || t.project_id || "Unassigned Project";
      if (!map[key]) {
        map[key] = [];
        groups.push({ projectKey: key, tasks: map[key] });
      }
      map[key].push(t);
    });

    return groups;
  }, [paginatedTasks]);

  // Reset page when search or filters change
  React.useEffect(() => {
    setCurrentPage(1)
  }, [searchTerm, statusFilter, taskFilter, itemsPerPage])

  return (
    <div className="space-y-4">
      {/* Search Bar & Filters */}
      <div className="flex flex-col xl:flex-row gap-3 justify-between items-start xl:items-center bg-white p-3 rounded-xl border border-slate-200 shadow-sm">
        <div className="relative w-full xl:max-w-md">
          <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
            <Search className="h-4 w-4 text-slate-400" />
          </div>
          <input
            type="text"
            className="block w-full pl-10 pr-3 py-2 border border-slate-200 rounded-lg leading-5 bg-slate-50 placeholder-slate-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 sm:text-sm transition-colors"
            placeholder="Search task, project code/name, assignee or tag…"
            value={searchInput}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </div>
        <div className="flex flex-wrap items-center gap-3 w-full xl:w-auto">
          {/* Toggle Grouping */}
          <Button
            variant={groupByProject ? "secondary" : "outline"}
            size="sm"
            onClick={() => setGroupByProject(!groupByProject)}
            className="h-9 gap-1.5 text-xs font-medium border-slate-200"
          >
            <FolderKanban className="w-4 h-4 text-emerald-600" />
            {groupByProject ? "Grouped by Project" : "Flat View"}
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger
              className="inline-flex items-center justify-center h-9 px-3 border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 rounded-lg text-sm font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-slate-200"
            >
              {taskFilter === "all" ? (
                <><Users className="w-4 h-4 mr-2 text-emerald-600" /> All Tasks</>
              ) : (
                <><User className="w-4 h-4 mr-2 text-blue-600" /> My Tasks</>
              )}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-[160px]">
              <DropdownMenuItem onClick={() => setTaskFilter("all")} className="cursor-pointer">
                <Users className="w-4 h-4 mr-2 text-emerald-600" /> All Tasks
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setTaskFilter("me")} className="cursor-pointer">
                <User className="w-4 h-4 mr-2 text-blue-600" /> My Tasks
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <DropdownMenu>
            <DropdownMenuTrigger
              className="inline-flex items-center justify-center h-9 px-3 border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 rounded-lg text-sm font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-slate-200"
            >
              <ListFilter className="w-4 h-4 mr-2 text-slate-500" />
              {STATUS_FILTER_LABEL[statusFilter] ?? statusFilter}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-[160px]">
              <DropdownMenuItem onClick={() => setStatusFilter("open")} className="cursor-pointer font-medium">Not done</DropdownMenuItem>
              <DropdownMenuItem onClick={() => setStatusFilter("overdue")} className="cursor-pointer font-medium text-rose-600">Overdue</DropdownMenuItem>
              <DropdownMenuItem onClick={() => setStatusFilter("all")} className="cursor-pointer">All</DropdownMenuItem>
              <DropdownMenuItem onClick={() => setStatusFilter("To Do")} className={`cursor-pointer ${getStatusTextColor("To Do")} font-medium`}>To Do</DropdownMenuItem>
              <DropdownMenuItem onClick={() => setStatusFilter("In Progress")} className={`cursor-pointer ${getStatusTextColor("In Progress")} font-medium`}>In Progress</DropdownMenuItem>
              <DropdownMenuItem onClick={() => setStatusFilter("Review")} className={`cursor-pointer ${getStatusTextColor("Review")} font-medium`}>Review</DropdownMenuItem>
              <DropdownMenuItem onClick={() => setStatusFilter("Done")} className={`cursor-pointer ${getStatusTextColor("Done")} font-medium`}>Done</DropdownMenuItem>
              <DropdownMenuItem onClick={() => setStatusFilter("Hold")} className={`cursor-pointer ${getStatusTextColor("Hold")} font-medium`}>On Hold</DropdownMenuItem>
              <DropdownMenuItem onClick={() => setStatusFilter("Cancel")} className={`cursor-pointer ${getStatusTextColor("Cancel")} font-medium`}>Cancelled</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-2 h-[36px]">
            <span className="text-xs text-slate-500 font-medium">Show:</span>
            <input
              type="number"
              min={1}
              className="w-14 py-1 text-sm bg-transparent border-none focus:outline-none focus:ring-0 text-center font-medium text-slate-700"
              value={itemsPerPage}
              onChange={(e) => {
                const val = e.target.value;
                setItemsPerPage(val === "" ? "" : parseInt(val));
              }}
              placeholder="All"
            />
          </div>
          <div className="text-sm text-slate-500 font-medium px-2 ml-auto xl:ml-2">
            Total: <span className="text-slate-900 font-bold">{filteredTasks.length}</span> tasks
          </div>
        </div>
      </div>

      {/* Data Container */}
      <div className="bg-white border border-slate-200 shadow-sm rounded-xl overflow-hidden">
        
        {/* Desktop Table View */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold uppercase text-[11px] tracking-wider">
              <tr>
                <th className="px-6 py-4 w-full">Task Name</th>
                <th className="px-6 py-4 text-center whitespace-nowrap w-[1%]">Project</th>
                <th className="px-6 py-4 text-left whitespace-nowrap w-[1%]">Assignee</th>
                <th className="px-6 py-4 text-center whitespace-nowrap w-[1%]">Timeline</th>
                <th className="px-6 py-4 text-center whitespace-nowrap w-[1%]">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {paginatedTasks.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-6 py-12 text-center text-slate-500">
                    <div className="flex flex-col items-center justify-center">
                      <div className="w-12 h-12 bg-slate-50 rounded-full flex items-center justify-center mb-3">
                        <Search className="w-6 h-6 text-slate-400" />
                      </div>
                      <p>No tasks found matching your criteria.</p>
                    </div>
                  </td>
                </tr>
              ) : groupByProject ? (
                groupedTasksList.map((group) => {
                  const isCollapsed = isGroupCollapsed(group.projectKey);
                  const firstTask = group.tasks[0] as any;
                  const pName = firstTask?.project_name || "";
                  const pColor = firstTask?.project_color || "";
                  const projectProgress = calculateProjectProgress(group.tasks);

                  return (
                    <React.Fragment key={`group-${group.projectKey}`}>
                      <tr
                        onClick={() => toggleProjectCollapse(group.projectKey)}
                        className="bg-slate-100/80 hover:bg-slate-200/80 cursor-pointer font-medium text-slate-800 transition-colors select-none"
                      >
                        <td colSpan={5} className="px-6 py-2.5">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                              {isCollapsed ? (
                                <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
                              ) : (
                                <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                              )}
                              <Badge
                                variant="outline"
                                className={`font-mono text-xs ${!pColor ? 'text-indigo-700 bg-indigo-50 border-indigo-200' : ''}`}
                                style={pColor ? { backgroundColor: `${pColor}1a`, color: pColor, borderColor: `${pColor}4d` } : {}}
                              >
                                {group.projectKey}
                              </Badge>
                              {pName && <span className="text-sm font-bold text-slate-700 truncate max-w-[300px]">{pName}</span>}
                              <Badge variant="secondary" className="bg-emerald-100 text-emerald-700 hover:bg-emerald-200 border-none font-bold text-xs px-2 rounded-full">
                                {projectProgress}%
                              </Badge>
                              <span className="text-xs text-slate-500 font-normal ml-1">
                                ({group.tasks.length} task{group.tasks.length > 1 ? 's' : ''})
                              </span>
                            </div>
                            <span className="text-[11px] text-slate-400 font-medium">
                              {isCollapsed ? "Click to expand" : "Click to collapse"}
                            </span>
                          </div>
                        </td>
                      </tr>

                      {!isCollapsed && group.tasks.map((task, idx) => {
                        const projectId = task.project_code || task.project_id || ""
                        const taskPColor = (task as any).project_color || ""
                        return (
                          <tr
                            key={task.task_id || task.id || idx}
                            className="hover:bg-slate-50/80 transition-colors group cursor-pointer"
                            onDoubleClick={() => {
                              setSelectedTask(task);
                              setIsEditModalOpen(true);
                            }}
                          >
                            <td className="px-6 py-4 pl-10">
                              <span className="font-medium text-slate-900 group-hover:text-emerald-600 transition-colors block w-full max-w-xs truncate" title={task.task_name}>
                                {task.task_name || "Untitled Task"}
                              </span>
                              <DependencyBadges waitingOn={task.waiting_on} dateConflict={task.date_conflict} />
                              <span className="flex items-center gap-1.5">
                                <PhaseTagList tags={phaseTagsOf((task as { custom_data?: unknown }).custom_data)} size="xs" />
                                {task.task_order && (
                                  <span className="text-[10px] text-slate-400 font-mono">#{task.task_order}</span>
                                )}
                              </span>
                            </td>
                            <td className="px-6 py-4 text-center whitespace-nowrap w-[1%]">
                              {projectId ? (
                                <Badge
                                  variant="outline"
                                  className={`font-mono text-[10px] transition-colors ${!taskPColor ? 'text-indigo-600 bg-indigo-50 border-indigo-100' : ''}`}
                                  style={taskPColor ? { backgroundColor: `${taskPColor}1a`, color: taskPColor, borderColor: `${taskPColor}4d` } : {}}
                                >
                                  {projectId}
                                </Badge>
                              ) : (
                                <span className="text-slate-400 italic text-xs">No Project</span>
                              )}
                            </td>
                            <td className="px-6 py-4 whitespace-nowrap w-[1%]">
                              <div className="flex flex-col gap-2 items-start">
                                {task.assignee && task.assignee !== "-" ? (
                                  task.assignee.split(',').map((name, i) => (
                                    <div key={i} className="flex items-center gap-2">
                                      <div className="w-6 h-6 rounded-full bg-slate-200 flex items-center justify-center text-[10px] font-bold text-slate-600 shrink-0">
                                        {name.trim().substring(0, 2).toUpperCase()}
                                      </div>
                                      <span className="text-slate-700 max-w-[140px] truncate" title={name.trim()}>
                                        {formatAssigneeName(name)}
                                      </span>
                                    </div>
                                  ))
                                ) : (
                                  <div className="flex items-center gap-2">
                                    <div className="w-6 h-6 rounded-full bg-slate-200 flex items-center justify-center text-[10px] font-bold text-slate-600 shrink-0">?</div>
                                    <span className="max-w-[120px] truncate text-slate-400 italic">Unassigned</span>
                                  </div>
                                )}
                              </div>
                            </td>
                            <td className="px-6 py-4 text-center whitespace-nowrap w-[1%]">
                              <div className="flex flex-col gap-1 text-xs text-slate-600 items-center">
                                {task.start_date && (
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-[9px] uppercase font-bold text-slate-400 w-8">Start</span>
                                    <span>{formatDateDDMMYYYY(task.start_date)}</span>
                                  </div>
                                )}
                                {task.due_date && (
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-[9px] uppercase font-bold text-slate-400 w-8">Due</span>
                                    <span className={task.status?.toLowerCase().includes("over") ? "text-rose-600 font-medium" : ""}>
                                      {formatDateDDMMYYYY(task.due_date)}
                                    </span>
                                  </div>
                                )}
                                {!task.start_date && !task.due_date && <span className="text-slate-400 italic">No dates</span>}
                              </div>
                            </td>
                            <td className="px-6 py-4 text-center whitespace-nowrap w-[1%]">
                              <div className="flex flex-col items-center justify-center gap-1.5 whitespace-nowrap">
                                <Badge className={`px-2 py-0.5 text-xs font-medium border ${getStatusColor(task.status || "")}`}>
                                  {task.status || "To Do"}
                                </Badge>
                                {task.percent_complete !== undefined && task.percent_complete !== "" && task.percent_complete !== null && (
                                  <div className="text-[10px] text-slate-500 font-medium text-center bg-white rounded-full border border-slate-100 shadow-sm px-2">
                                    {task.percent_complete}%
                                  </div>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </React.Fragment>
                  );
                })
              ) : (
                paginatedTasks.map((task, idx) => {
                  const projectId = task.project_code || task.project_id || ""
                  const taskPColor = (task as any).project_color || ""

                  return (
                    <tr
                      key={task.task_id || task.id || idx}
                      className="hover:bg-slate-50/80 transition-colors group cursor-pointer"
                      onDoubleClick={() => {
                        setSelectedTask(task);
                        setIsEditModalOpen(true);
                      }}
                    >
                      <td className="px-6 py-4">
                        <span className="font-medium text-slate-900 group-hover:text-emerald-600 transition-colors block w-full max-w-xs truncate" title={task.task_name}>
                          {task.task_name || "Untitled Task"}
                        </span>
                        <DependencyBadges waitingOn={task.waiting_on} dateConflict={task.date_conflict} />
                        <PhaseTagList tags={phaseTagsOf((task as { custom_data?: unknown }).custom_data)} size="xs" />
                        {task.task_order && (
                          <span className="text-[10px] text-slate-400 font-mono">#{task.task_order}</span>
                        )}
                      </td>
                      <td className="px-6 py-4 text-center whitespace-nowrap w-[1%]">
                        {projectId ? (
                          <Badge
                            variant="outline"
                            className={`font-mono text-[10px] transition-colors ${!taskPColor ? 'text-indigo-600 bg-indigo-50 border-indigo-100' : ''}`}
                            style={taskPColor ? { backgroundColor: `${taskPColor}1a`, color: taskPColor, borderColor: `${taskPColor}4d` } : {}}
                          >
                            {projectId}
                          </Badge>
                        ) : (
                          <span className="text-slate-400 italic text-xs">No Project</span>
                        )}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap w-[1%]">
                        <div className="flex flex-col gap-2 items-start">
                          {task.assignee && task.assignee !== "-" ? (
                            task.assignee.split(',').map((name, i) => (
                              <div key={i} className="flex items-center gap-2">
                                <div className="w-6 h-6 rounded-full bg-slate-200 flex items-center justify-center text-[10px] font-bold text-slate-600 shrink-0">
                                  {name.trim().substring(0, 2).toUpperCase()}
                                </div>
                                <span className="text-slate-700 max-w-[140px] truncate" title={name.trim()}>
                                  {formatAssigneeName(name)}
                                </span>
                              </div>
                            ))
                          ) : (
                            <div className="flex items-center gap-2">
                              <div className="w-6 h-6 rounded-full bg-slate-200 flex items-center justify-center text-[10px] font-bold text-slate-600 shrink-0">?</div>
                              <span className="max-w-[120px] truncate text-slate-400 italic">Unassigned</span>
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="px-6 py-4 text-center whitespace-nowrap w-[1%]">
                        <div className="flex flex-col gap-1 text-xs text-slate-600 items-center">
                          {task.start_date && (
                            <div className="flex items-center gap-1.5">
                              <span className="text-[9px] uppercase font-bold text-slate-400 w-8">Start</span>
                              <span>{formatDateDDMMYYYY(task.start_date)}</span>
                            </div>
                          )}
                          {task.due_date && (
                            <div className="flex items-center gap-1.5">
                              <span className="text-[9px] uppercase font-bold text-slate-400 w-8">Due</span>
                              <span className={task.status?.toLowerCase().includes("over") ? "text-rose-600 font-medium" : ""}>
                                {formatDateDDMMYYYY(task.due_date)}
                              </span>
                            </div>
                          )}
                          {!task.start_date && !task.due_date && <span className="text-slate-400 italic">No dates</span>}
                        </div>
                      </td>
                      <td className="px-6 py-4 text-center whitespace-nowrap w-[1%]">
                        <div className="flex flex-col items-center justify-center gap-1.5 whitespace-nowrap">
                          <Badge className={`px-2 py-0.5 text-xs font-medium border ${getStatusColor(task.status || "")}`}>
                            {task.status || "To Do"}
                          </Badge>
                          {task.percent_complete !== undefined && task.percent_complete !== "" && task.percent_complete !== null && (
                            <div className="text-[10px] text-slate-500 font-medium text-center bg-white rounded-full border border-slate-100 shadow-sm px-2">
                              {task.percent_complete}%
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile Card View */}
        <div className="block md:hidden divide-y divide-slate-100">
          {paginatedTasks.length === 0 ? (
            <div className="px-6 py-12 text-center text-slate-500">
              <div className="flex flex-col items-center justify-center">
                <div className="w-12 h-12 bg-slate-50 rounded-full flex items-center justify-center mb-3">
                  <Search className="w-6 h-6 text-slate-400" />
                </div>
                <p>No tasks found matching your criteria.</p>
              </div>
            </div>
          ) : groupByProject ? (
            groupedTasksList.map((group) => {
              const isCollapsed = isGroupCollapsed(group.projectKey);
              const firstTask = group.tasks[0] as any;
              const pName = firstTask?.project_name || "";
              const pColor = firstTask?.project_color || "";
              const projectProgress = calculateProjectProgress(group.tasks);

              return (
                <div key={`mobile-group-${group.projectKey}`} className="flex flex-col">
                  {/* Mobile Group Header */}
                  <div
                    onClick={() => toggleProjectCollapse(group.projectKey)}
                    className="flex flex-col gap-2 p-4 bg-slate-100/80 cursor-pointer active:bg-slate-200/80 transition-colors"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        {isCollapsed ? <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" /> : <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />}
                        <Badge
                          variant="outline"
                          className={`font-mono text-xs ${!pColor ? 'text-indigo-700 bg-indigo-50 border-indigo-200' : ''}`}
                          style={pColor ? { backgroundColor: `${pColor}1a`, color: pColor, borderColor: `${pColor}4d` } : {}}
                        >
                          {group.projectKey}
                        </Badge>
                      </div>
                      <Badge variant="secondary" className="bg-emerald-100 text-emerald-700 border-none font-bold text-xs px-2 rounded-full shrink-0">
                        {projectProgress}%
                      </Badge>
                    </div>
                    <div className="flex items-center justify-between ml-6">
                      {pName && <span className="text-sm font-bold text-slate-700 line-clamp-1">{pName}</span>}
                      <span className="text-xs text-slate-500 font-normal whitespace-nowrap ml-2">
                        ({group.tasks.length} tasks)
                      </span>
                    </div>
                  </div>

                  {/* Mobile Group Cards */}
                  {!isCollapsed && (
                    <div className="divide-y divide-slate-100 bg-white">
                      {group.tasks.map((task, idx) => {
                        const projectId = task.project_code || task.project_id || ""
                        const taskPColor = (task as any).project_color || ""
                        
                        return (
                          <div key={task.task_id || task.id || idx} className="p-4 active:bg-slate-50 transition-colors cursor-pointer space-y-3" onClick={() => { setSelectedTask(task); setIsEditModalOpen(true); }}>
                            <div className="flex justify-between items-start gap-3">
                              <div className="flex flex-col">
                                <span className="font-medium text-slate-900 line-clamp-2 leading-tight">
                                  {task.task_name || "Untitled Task"}
                                </span>
                                <DependencyBadges waitingOn={task.waiting_on} dateConflict={task.date_conflict} />
                                {task.task_order && <span className="text-[10px] text-slate-400 font-mono mt-0.5">#{task.task_order}</span>}
                              </div>
                              <div className="flex flex-col items-end gap-1 shrink-0">
                                <Badge className={`px-2 py-0.5 text-[10px] font-medium border ${getStatusColor(task.status || "")}`}>
                                  {task.status || "To Do"}
                                </Badge>
                                {task.percent_complete !== undefined && task.percent_complete !== "" && task.percent_complete !== null && (
                                  <span className="text-[9px] text-slate-500 font-bold">{task.percent_complete}%</span>
                                )}
                              </div>
                            </div>
                            
                            <div className="flex flex-wrap items-end justify-between gap-3 text-xs">
                              <div className="flex flex-col gap-1.5">
                                <div className="flex flex-wrap items-center gap-1.5 text-slate-600">
                                  <Users className="w-3.5 h-3.5 opacity-70" />
                                  <span className="line-clamp-1">{formatAssigneeName(task.assignee || 'Unassigned')}</span>
                                </div>
                              </div>
                              <div className="flex flex-col items-end gap-0.5 text-[10px] text-slate-500">
                                {task.start_date && (
                                  <span className="flex items-center gap-1"><span className="uppercase font-bold text-slate-400">Start:</span> {formatDateDDMMYYYY(task.start_date)}</span>
                                )}
                                {task.due_date && (
                                  <span className="flex items-center gap-1"><span className="uppercase font-bold text-slate-400">Due:</span> <span className={task.status?.toLowerCase().includes("over") ? "text-rose-600 font-medium" : ""}>{formatDateDDMMYYYY(task.due_date)}</span></span>
                                )}
                                {!task.start_date && !task.due_date && <span className="italic">No dates</span>}
                              </div>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              );
            })
          ) : (
            paginatedTasks.map((task, idx) => {
              const projectId = task.project_code || task.project_id || ""
              const taskPColor = (task as any).project_color || ""
              
              return (
                <div key={task.task_id || task.id || idx} className="p-4 active:bg-slate-50 transition-colors cursor-pointer space-y-3" onClick={() => { setSelectedTask(task); setIsEditModalOpen(true); }}>
                  <div className="flex justify-between items-start gap-3">
                    <div className="flex flex-col">
                      <span className="font-medium text-slate-900 line-clamp-2 leading-tight">
                        {task.task_name || "Untitled Task"}
                      </span>
                      <DependencyBadges waitingOn={task.waiting_on} dateConflict={task.date_conflict} />
                      {task.task_order && <span className="text-[10px] text-slate-400 font-mono mt-0.5">#{task.task_order}</span>}
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <Badge className={`px-2 py-0.5 text-[10px] font-medium border ${getStatusColor(task.status || "")}`}>
                        {task.status || "To Do"}
                      </Badge>
                      {task.percent_complete !== undefined && task.percent_complete !== "" && task.percent_complete !== null && (
                        <span className="text-[9px] text-slate-500 font-bold">{task.percent_complete}%</span>
                      )}
                    </div>
                  </div>
                  
                  <div className="flex flex-wrap items-end justify-between gap-3 text-xs">
                    <div className="flex flex-col gap-2">
                      {projectId && (
                        <Badge variant="outline" className={`w-fit font-mono text-[9px] ${!taskPColor ? 'text-indigo-600 bg-indigo-50 border-indigo-100' : ''}`} style={taskPColor ? { backgroundColor: `${taskPColor}1a`, color: taskPColor, borderColor: `${taskPColor}4d` } : {}}>
                          {projectId}
                        </Badge>
                      )}
                      <div className="flex items-center gap-1.5 text-slate-600">
                        <Users className="w-3.5 h-3.5 opacity-70" />
                        <span className="line-clamp-1">{formatAssigneeName(task.assignee || 'Unassigned')}</span>
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-0.5 text-[10px] text-slate-500">
                      {task.start_date && (
                        <span className="flex items-center gap-1"><span className="uppercase font-bold text-slate-400">Start:</span> {formatDateDDMMYYYY(task.start_date)}</span>
                      )}
                      {task.due_date && (
                        <span className="flex items-center gap-1"><span className="uppercase font-bold text-slate-400">Due:</span> <span className={task.status?.toLowerCase().includes("over") ? "text-rose-600 font-medium" : ""}>{formatDateDDMMYYYY(task.due_date)}</span></span>
                      )}
                      {!task.start_date && !task.due_date && <span className="italic">No dates</span>}
                    </div>
                  </div>
                </div>
              )
            })
          )}
        </div>
        
        {/* Pagination Controls */}
        {totalPages > 1 && (
          <div className="px-4 py-4 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-3 bg-slate-50/50">
            <span className="text-sm text-slate-500 font-medium text-center sm:text-left">
              Showing {(currentPage - 1) * safeItemsPerPage + 1} to {Math.min(currentPage * safeItemsPerPage, filteredTasks.length)} of {filteredTasks.length} entries
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                disabled={currentPage === 1}
                className="h-8 w-8 p-0"
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <div className="text-sm font-medium text-slate-700 px-2">
                Page {currentPage} of {totalPages}
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                disabled={currentPage === totalPages}
                className="h-8 w-8 p-0"
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Edit Task Modal */}
      {selectedTask && (
        <EditTaskModal
          isOpen={isEditModalOpen}
          onClose={() => {
            setIsEditModalOpen(false)
            setSelectedTask(null)
          }}
          onSaved={() => {
            router.refresh()
          }}
          users={users}
          projectId={selectedTask.project_id || selectedTask.project_code || ""}
          task={selectedTask}
          tasks={tasks}
        />
      )}
    </div>
  )
}

