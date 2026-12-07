'use client';

import { useState, useEffect, useRef } from 'react';
import { ReactNode } from 'react';
import { Sidebar } from './Sidebar';
import { Header } from './Header';
import { cn } from '@/lib/utils';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useSession, signOut } from 'next-auth/react';
import { api as axios } from '@/lib/axios';
import { showToast } from '@/utils';

interface MainLayoutProps {
  children: ReactNode;
  /** แสดงเมนู Reports (คำนวณจากสิทธิ์ใน DB ฝั่ง server — canViewReports) */
  canViewReports?: boolean;
}

export function MainLayout({ children, canViewReports = false }: MainLayoutProps) {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const pathname = usePathname();
  const { data: session, status } = useSession();
  const hasWarnedRef = useRef(false);

  // ออกจากระบบอัตโนมัติเมื่อ session หมดอายุ (12 ชม. หลัง login)
  useEffect(() => {
    if (status === 'loading') return;
    if (status === 'unauthenticated') {
      signOut({ callbackUrl: '/auth/signin' });
      return;
    }
    // session หมดอายุ (12 ชม.) หรือ Google ต้องอนุญาตใหม่ → login ใหม่
    if (session?.error === 'SessionExpired') {
      signOut({ callbackUrl: '/auth/signin' });
      return;
    }
    if (session?.error === 'GoogleReconnectRequired') {
      signOut({ callbackUrl: '/auth/signin?reconsent=1' });
      return;
    }

    // Poll every 60s to catch expiry
    const interval = setInterval(async () => {
      try {
        const res = await axios.get('/api/auth/session');
        const data = res.data;
        if (!data || !data.user) {
          if (!hasWarnedRef.current) {
            hasWarnedRef.current = true;
            showToast.error('Session expired', 'Signing out…');
            setTimeout(() => signOut({ callbackUrl: '/auth/signin' }), 2000);
          }
        }
      } catch {
        // silent poll retry
      }
    }, 60 * 1000); // every 1 minute

    return () => clearInterval(interval);
  }, [status, session]);



  // Close mobile menu on route change
  // Note: we can use useEffect, but to avoid synchronous setState warning:
  useEffect(() => {
    // A small timeout avoids synchronous update warnings during React render phase
    const timeoutId = setTimeout(() => {
      setIsMobileMenuOpen(false);
    }, 0);
    return () => clearTimeout(timeoutId);
  }, [pathname]);

  return (
    <div className="flex h-screen overflow-hidden bg-slate-50 font-sans text-slate-900 relative print:block print:h-auto print:overflow-visible print:bg-white">
      {/* Mobile sidebar backdrop */}
      {isMobileMenuOpen && (
        <div 
          className="fixed inset-0 z-40 bg-slate-900/80 backdrop-blur-sm lg:hidden transition-opacity"
          onClick={() => setIsMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar for mobile and desktop */}
      <div className={cn(
        "flex-shrink-0 transition-[width,transform] duration-200 ease-out print:hidden",
        "fixed inset-y-0 left-0 z-50 lg:static lg:z-auto",
        isMobileMenuOpen ? "translate-x-0 w-64" : "-translate-x-full lg:translate-x-0",
        isCollapsed ? "lg:w-20" : "lg:w-64"
      )}>
        <Sidebar canViewReports={canViewReports} isCollapsed={isCollapsed} toggleCollapse={() => setIsMobileMenuOpen(false)} />
      </div>

      <div className="flex flex-col flex-1 min-w-0 transition-[width,margin] duration-200 ease-out relative print:block">
        <Header 
          toggleCollapse={() => setIsMobileMenuOpen(true)} 
          isCollapsed={isCollapsed}
          toggleDesktopCollapse={() => setIsCollapsed(!isCollapsed)}
        />

        <main className="flex-1 overflow-y-auto bg-slate-50/50 relative print:overflow-visible print:bg-white">
          {/* Subtle background decoration */}
          <div className="absolute inset-0 bg-[linear-gradient(to_right,#f1f5f9_1px,transparent_1px),linear-gradient(to_bottom,#f1f5f9_1px,transparent_1px)] bg-[size:4rem_4rem] [mask-image:radial-gradient(ellipse_60%_50%_at_50%_0%,#000_70%,transparent_100%)] pointer-events-none opacity-40"></div>

          <div className="w-full px-2 py-4 sm:px-4 md:py-6 lg:px-8 relative">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
