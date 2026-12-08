'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard,
  ListTodo,
  Settings,
  X,
  PieChart,
  FolderKanban,
  CalendarRange,
  GanttChartSquare,
  AlertTriangle,
  Network,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { activeNavHref, visibleNavSections, type NavSection } from '@/components/layout/navSections';

interface SidebarProps {
  isCollapsed?: boolean;
  toggleCollapse?: () => void;
  /** เมนู Reports — มาจาก canViewReports() ฝั่ง server (ไม่เดาจากชื่อ role) */
  canViewReports?: boolean;
}

/** หมวดเมนู (หัวข้อแสดงตลอด พับไม่ได้) — เมนูที่ต้องมีสิทธิ์ใส่ `requires` */
const NAV_SECTIONS: NavSection<LucideIcon>[] = [
  {
    title: 'Overview',
    items: [
      { name: 'Dashboard', href: '/', icon: LayoutDashboard },
      { name: 'Tasks & Workspace', href: '/tasks', icon: ListTodo },
    ],
  },
  {
    title: 'Planning & Tracking',
    items: [
      { name: 'Projects', href: '/projects', icon: FolderKanban },
      { name: 'Timeline', href: '/timeline', icon: GanttChartSquare },
      { name: 'Team Calendar', href: '/weekly', icon: CalendarRange },
      { name: 'Issue Log', href: '/issues', icon: AlertTriangle },
    ],
  },
  {
    title: 'Organization & Insights',
    items: [
      { name: 'Org Chart', href: '/org', icon: Network },
      { name: 'Reports', href: '/reports', icon: PieChart, requires: 'reports' },
    ],
  },
];

const FOOTER_ITEM = { name: 'Settings', href: '/settings', icon: Settings };

export function Sidebar({ isCollapsed = false, toggleCollapse, canViewReports = false }: SidebarProps) {
  const pathname = usePathname() || '/';
  const sections = visibleNavSections(NAV_SECTIONS, { reports: canViewReports });
  // เทียบกับทุกเมนู (รวม Settings) เพื่อเลือกเมนูที่ตรงที่สุดเพียงเมนูเดียว
  const activeHref = activeNavHref(pathname, [...NAV_SECTIONS.flatMap((sec) => sec.items), FOOTER_ITEM].map((i) => i.href));

  const renderLink = (item: { name: string; href: string; icon: LucideIcon }) => {
    const isActive = item.href === activeHref;
    const Icon = item.icon;
    return (
      <Link
        key={item.href}
        href={item.href}
        title={isCollapsed ? item.name : undefined}
        aria-current={isActive ? 'page' : undefined}
        className={cn(
          isActive
            ? 'bg-gradient-to-r from-emerald-500 to-emerald-600 text-white shadow-lg shadow-emerald-500/25'
            : 'hover:bg-slate-800/60 text-slate-400 hover:text-white',
          'group flex items-center rounded-xl py-2.5 text-sm font-medium transition-colors duration-200 ease-out',
          isCollapsed ? 'justify-center px-0' : 'px-3 mx-2'
        )}
      >
        <Icon
          className={cn(
            isActive ? 'text-white drop-shadow-sm' : 'text-slate-400 group-hover:text-white',
            'h-5 w-5 flex-shrink-0 transition-colors',
            !isCollapsed && 'mr-3'
          )}
          aria-hidden="true"
        />
        {!isCollapsed && <span>{item.name}</span>}
      </Link>
    );
  };

  return (
    <div className={cn(
      "flex h-full flex-col bg-slate-900/95 backdrop-blur-md border-r border-slate-800 text-slate-300 transition-[width] duration-200 ease-out",
      isCollapsed ? "w-20" : "w-64"
    )}>
      <div className={cn(
        "flex h-16 items-center border-b border-slate-800/50",
        isCollapsed ? "justify-center px-0" : "px-5 justify-between"
      )}>
        <div className="flex items-center gap-2.5">
          <div className="flex-shrink-0 flex items-center justify-center">
            <div className="h-9 w-9 rounded-lg bg-gradient-to-br from-blue-500 to-emerald-600 flex items-center justify-center text-white">
              <FolderKanban className="h-5 w-5" aria-hidden="true" />
            </div>
          </div>
          {!isCollapsed && (
            <span className="text-lg font-bold text-white tracking-wide transition-opacity duration-300">Project Tracker</span>
          )}
        </div>
        {toggleCollapse && !isCollapsed && (
          <Button variant="ghost" size="icon" onClick={toggleCollapse} className="lg:hidden text-slate-400 hover:text-white hover:bg-slate-800 h-8 w-8" aria-label="Close menu">
            <X className="h-5 w-5" />
          </Button>
        )}
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4" aria-label="Main">
        {sections.map((section, idx) => (
          <div key={section.title} role="group" aria-label={section.title} className={cn(idx > 0 && (isCollapsed ? 'mt-2' : 'mt-5'))}>
            {isCollapsed ? (
              // ย่อแล้ว: ซ่อนชื่อหมวด ใช้เส้นคั่นแทน (หมวดแรกไม่ต้องมีเส้น)
              idx > 0 && <div role="separator" className="mx-3 mb-2 h-px bg-slate-700/70" />
            ) : (
              <div className="px-3 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                {section.title}
              </div>
            )}
            <div className="space-y-1">{section.items.map(renderLink)}</div>
          </div>
        ))}
      </nav>

      <div className="p-4 border-t border-slate-800">
        {renderLink(FOOTER_ITEM)}
      </div>
    </div>
  );
}
