"use client";
import { startNavProgress } from "@/components/layout/NavigationProgress";

import { useState, useEffect, useRef, useMemo } from "react";
import { useRouter } from "next/navigation";
import { isInternalPath, isInternalApiPath, SAFE_ACTION_METHODS } from "@/lib/safeLink";
import { Bell } from "lucide-react";
import { api as axios } from '@/lib/axios';
import { updateNotification } from '@/services/api';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatDistanceToNow } from "date-fns";

export function NotificationDropdown() {
  const router = useRouter();
  const [notifications, setNotifications] = useState<any[]>([]);
  const remindedEventsRef = useRef<Set<string>>(new Set());
  const remindedTasksRef = useRef<Set<string>>(new Set());

  const unreadCount = useMemo(
    () => notifications.filter((n) => String(n.is_read) !== "true").length,
    [notifications]
  );

  // Meeting reminder: check upcoming Google Calendar events
  useEffect(() => {
    const checkUpcoming = async () => {
      try {
        const now = new Date();
        const year = now.getFullYear();
        const month = now.getMonth() + 1;
        const res = await axios.get(`/api/calendar/events?year=${year}&month=${month}`);
        if (res.data.status !== "success") return;
        const events: any[] = res.data.data;
        events.forEach(ev => {
          if (!ev.start || ev.isAllDay) return;
          const evStart = new Date(ev.start);
          const diffMs = evStart.getTime() - now.getTime();
          const diffMin = diffMs / 60000;
          // Alert if event is 10-15 minutes away and not yet reminded
          if (diffMin >= 0 && diffMin <= 15 && !remindedEventsRef.current.has(ev.id)) {
            remindedEventsRef.current.add(ev.id);
            const minLeft = Math.round(diffMin);
            // Push to local notifications list
            setNotifications(prev => [{
              id: `gcal-reminder-${ev.id}`,
              title: `Meeting starting soon`,
              message: `${ev.summary} in ${minLeft} min${ev.location ? ` — ${ev.location}` : ''}`,
              is_read: "false",
              link: ev.hangoutLink || ev.htmlLink || null,
              created_at: new Date().toISOString(),
              type: 'calendar',
            }, ...prev]);
          }
        });
      } catch {
        // silent fail
      }
    };
    checkUpcoming();
    const interval = setInterval(checkUpcoming, 60000); // check every minute
    return () => clearInterval(interval);
  }, []);

  // Check near overdue tasks
  useEffect(() => {
    const checkNearOverdue = async () => {
      try {
        const res = await axios.get('/api/notifications/near-overdue');
        if (res.data.status !== "success") return;
        const overdueAlerts = res.data.data;
        if (!overdueAlerts || overdueAlerts.length === 0) return;

        let addedCount = 0;
        overdueAlerts.forEach((alert: any) => {
          // Check if we already reminded this exact alert id (project-based)
          // To be safe, we also check if any of the tasks in this project were already reminded
          const hasNewTaskToRemind = alert.task_ids.some((tid: string) => !remindedTasksRef.current.has(tid));
          
          if (hasNewTaskToRemind) {
            // Mark all these tasks as reminded
            alert.task_ids.forEach((tid: string) => remindedTasksRef.current.add(tid));
            
            setNotifications(prev => {
              // If there's an existing unread alert for this project, replace it
              const filtered = prev.filter(n => n.id !== alert.id);
              return [alert, ...filtered];
            });
            addedCount++;
          }
        });
        void addedCount;
      } catch (err) {
        // silent fail
      }
    };
    
    // Slight delay so we don't fire everything exactly at the same ms on load
    setTimeout(checkNearOverdue, 2000);
    const interval = setInterval(checkNearOverdue, 60000); // check every minute
    return () => clearInterval(interval);
  }, []);

  // Check LINE OA connection status and remind in bell if unlinked
  useEffect(() => {
    const checkLineLink = async () => {
      try {
        const res = await axios.get("/api/line/link");
        if (res.data?.status !== "success") return;
        const linked = Boolean(res.data?.data?.linked);
        const dismissed =
          typeof window !== "undefined" &&
          sessionStorage.getItem("line-link-reminder-dismissed") === "1";

        setNotifications((prev) => {
          const withoutLine = prev.filter((n) => n.id !== "line-link-reminder");
          if (linked || dismissed) return withoutLine;
          return [
            {
              id: "line-link-reminder",
              title: "LINE OA not connected",
              message: "Open Settings to connect your account for reporting issues and updating tasks via LINE",
              is_read: "false",
              link: "/settings",
              created_at: new Date().toISOString(),
              type: "line-link",
            },
            ...withoutLine,
          ];
        });
      } catch {
        // silent fail
      }
    };

    checkLineLink();
    window.addEventListener("line-link-updated", checkLineLink);
    return () => window.removeEventListener("line-link-updated", checkLineLink);
  }, []);

  useEffect(() => {
    fetchNotifications();
    
    // Auto-refresh notifications every 30 seconds
    const interval = setInterval(fetchNotifications, 5 * 60 * 1000); // every 5 minutes
    return () => clearInterval(interval);
  }, []);

  const fetchNotifications = async () => {
    try {
      const res = await axios.get("/api/notifications");
      if (res.data.status === "success") {
        setNotifications(prev => {
          // Keep local calendar reminders, near-overdue alerts, and LINE link reminder
          const locals = prev.filter(
            n =>
              n.id &&
              (n.id.toString().startsWith('gcal-reminder-') ||
                n.id.toString().startsWith('near-overdue-') ||
                n.id === 'line-link-reminder')
          );
          return [...locals, ...res.data.data];
        });
      }
    } catch (error) {
      console.error("Failed to fetch notifications:", error);
    }
  };

  const handleMarkAsRead = async (id?: string) => {
    try {
      if (id) {
        if (id === 'line-link-reminder') {
          if (typeof window !== 'undefined') {
            sessionStorage.setItem('line-link-reminder-dismissed', '1');
          }
          setNotifications(prev => prev.filter(n => n.id !== id));
          return;
        }
        if (id.toString().startsWith('gcal-reminder-') || id.toString().startsWith('near-overdue-')) {
          setNotifications(prev => prev.filter(n => n.id !== id));
          return;
        }
        await updateNotification({ notification_id: id });
        setNotifications(prev => prev.map(n => n.id === id ? { ...n, is_read: "true" } : n));
      } else {
        await updateNotification({ mark_all: true });
        if (typeof window !== 'undefined') {
          sessionStorage.setItem('line-link-reminder-dismissed', '1');
        }
        // When marking all as read, we can remove local reminders
        setNotifications(prev =>
          prev
            .map(n => ({ ...n, is_read: "true" }))
            .filter(
              n =>
                !n.id ||
                (!n.id.toString().startsWith('gcal-reminder-') &&
                  !n.id.toString().startsWith('near-overdue-') &&
                  n.id !== 'line-link-reminder')
            )
        );
      }
    } catch (error) {
      console.error("Failed to mark notification as read:", error);
    }
  };

  const handleActionExecute = async (e: React.MouseEvent, action: any, notificationId: string) => {
    e.stopPropagation(); // Prevent dropdown from closing or triggering link
    const method = String(action?.method || 'POST').toUpperCase();
    // เรียกได้เฉพาะ API ภายในแอป และไม่อนุญาต DELETE จากปุ่มใน notification
    if (!isInternalApiPath(action?.api) || !(SAFE_ACTION_METHODS as readonly string[]).includes(method)) {
      console.warn("Blocked unsafe notification action:", action);
      return;
    }
    try {
      const config = {
        method,
        url: action.api,
        data: action.body || {}
      };
      await axios(config);
      // Mark as read after success
      handleMarkAsRead(notificationId);
      // Re-fetch or dispatch an event to refresh main UI (optional)
      window.dispatchEvent(new Event('refresh-tasks'));
    } catch (error) {
      console.error("Failed to execute action:", error);
      alert("Something went wrong. Please try again.");
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="relative -m-2.5 p-2.5 text-slate-400 hover:text-slate-500 outline-none">
        <span className="sr-only">View notifications</span>
        <Bell className="h-5 w-5" aria-hidden="true" />
        {unreadCount > 0 && (
          <span className="absolute top-2 right-2.5 h-2 w-2 rounded-full bg-red-500 ring-2 ring-white" />
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 bg-white/95 backdrop-blur-xl">
        <div className="flex items-center justify-between px-3 py-2">
          <span className="text-sm font-semibold text-slate-900">Notifications</span>
          {unreadCount > 0 && (
            <button 
              onClick={() => handleMarkAsRead()}
              className="text-xs text-emerald-600 hover:text-emerald-800 font-medium"
            >
              Mark all as read
            </button>
          )}
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuGroup className="max-h-[300px] overflow-y-auto">
          {notifications.length === 0 ? (
            <div className="px-4 py-6 text-center text-sm text-slate-500">
              No notifications yet.
            </div>
          ) : (
            notifications.map((notif) => (
              <DropdownMenuItem 
                key={notif.id} 
                className={`flex flex-col items-start p-3 cursor-pointer ${String(notif.is_read) !== "true" ? "bg-slate-50" : ""}`}
                onClick={() => {
                  if (String(notif.is_read) !== "true") {
                    handleMarkAsRead(notif.id);
                  }
                  // เปิดเฉพาะลิงก์ภายในแอป (กันลิงก์ phishing ไปเว็บภายนอก)
                  if (notif.id === 'line-link-reminder') {
                    startNavProgress();
                    router.push('/settings');
                  } else if (isInternalPath(notif.link)) {
                    window.open(notif.link, '_blank', 'noopener,noreferrer');
                  }
                }}
              >
                <div className="flex justify-between w-full mb-1">
                  <div className="flex items-center gap-1.5">
                    <Bell className="w-3.5 h-3.5 text-slate-400" />
                    <span className={`text-sm font-medium ${String(notif.is_read) !== "true" ? "text-slate-900" : "text-slate-700"}`}>
                      {notif.title}
                    </span>
                  </div>
                  {String(notif.is_read) !== "true" && (
                    <span className="h-2 w-2 rounded-full bg-emerald-500 shrink-0 mt-1" />
                  )}
                </div>
                <span className="text-xs text-slate-500 line-clamp-2">{notif.message}</span>
                <span className="text-[10px] text-slate-400 mt-2 block">
                  {notif.created_at && !isNaN(new Date(notif.created_at).getTime()) 
                    ? formatDistanceToNow(new Date(notif.created_at), { addSuffix: true }) 
                    : ''}
                </span>
                
                {notif.actions && Array.isArray(notif.actions) && notif.actions.length > 0 && (
                  <div className="flex gap-2 mt-3 w-full">
                    {notif.actions.map((action: any, idx: number) => (
                      <button
                        key={idx}
                        onClick={(e) => handleActionExecute(e, action, notif.id)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md shadow-sm transition-colors ${
                          action.style === 'danger' 
                            ? 'bg-red-50 text-red-600 hover:bg-red-100'
                            : action.style === 'secondary'
                            ? 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                            : 'bg-emerald-600 text-white hover:bg-emerald-700'
                        }`}
                      >
                        {action.label}
                      </button>
                    ))}
                  </div>
                )}
              </DropdownMenuItem>
            ))
          )}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
