import { MainLayout } from "@/components/layout/MainLayout";
import { getSessionContext } from "@/lib/permissions";
import { isPendingRole } from "@/lib/roles";
import { UnregisteredUserPopup } from "@/components/ui/UnregisteredUserPopup";
import { NavigationProgress } from "@/components/layout/NavigationProgress";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const ctx = await getSessionContext();
  
  // If the user can login (has a session) but has no ID, they are not in the database
  const isUnregistered = ctx && !ctx.id;
  // Self-registered, waiting for an admin to assign a role
  const isPending = !!ctx?.id && isPendingRole(ctx.role_system);

  return (
    <>
      <NavigationProgress />
      <MainLayout>{children}</MainLayout>
      {(isUnregistered || isPending) && <UnregisteredUserPopup forcePending={isPending} />}
    </>
  );
}
