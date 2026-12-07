import { MainLayout } from "@/components/layout/MainLayout";
import { canViewReports, getSessionContext, isActiveContext } from "@/lib/permissions";
import { UnregisteredUserPopup } from "@/components/ui/UnregisteredUserPopup";
import { NavigationProgress } from "@/components/layout/NavigationProgress";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const ctx = await getSessionContext();
  
  // login ได้แต่ยังไม่มีบัญชีในระบบ หรือรอแอดมินกำหนด role
  // ไม่ render หน้าเว็บด้านหลังเลย (เดิมเป็นแค่ overlay ที่ปิดด้วย DevTools ได้)
  if (ctx && !isActiveContext(ctx)) {
    return <UnregisteredUserPopup />;
  }

  return (
    <>
      <NavigationProgress />
      <MainLayout canViewReports={await canViewReports(ctx)}>{children}</MainLayout>
    </>
  );
}
