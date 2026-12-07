import { redirect } from "next/navigation";
import { Bell, History, LayoutTemplate, ShieldCheck, UserCircle2, Settings2 } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { canManageTemplates, canViewAuditTrail, getSessionContext, getRolePermissions, type RbacScope, isActiveContext } from "@/lib/permissions";
import { TemplateManager } from "@/components/templates/TemplateManager";
import { getLineOaBasicId } from "@/lib/line";
import { isLineLoginConfigured } from "@/lib/lineOAuth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LineConnectCard, type LineLinkStatus } from "@/components/settings/LineConnectCard";
import { AdminPanel } from "@/components/settings/AdminPanel";
import { canManageLimits } from "@/lib/limitService";
import { NotificationPrefs } from "@/components/settings/NotificationPrefs";
import { ActivityLog } from "@/components/settings/ActivityLog";
import { departmentLabel, listAllDepartments, listAssignableDepartments } from "@/lib/departmentService";

const SCOPE_LABEL: Record<RbacScope, string> = {
  GLOBAL: "Whole organization",
  DEPT: "Own department",
  OWNED: "Own items only",
  NONE: "No access",
};

const SCOPE_STYLE: Record<RbacScope, string> = {
  GLOBAL: "bg-emerald-50 text-emerald-700 border-emerald-200",
  DEPT: "bg-sky-50 text-sky-700 border-sky-200",
  OWNED: "bg-amber-50 text-amber-700 border-amber-200",
  NONE: "bg-slate-50 text-slate-500 border-slate-200",
};

type PermissionKey = "viewScope" | "projectEditScope" | "taskEditScope" | "userManageScope";

const PERMISSION_ROWS: { key: PermissionKey; label: string; short: string }[] = [
  { key: "viewScope", label: "View projects and tasks", short: "View" },
  { key: "projectEditScope", label: "Edit / reschedule projects", short: "Edit projects" },
  { key: "taskEditScope", label: "Edit tasks", short: "Edit tasks" },
  { key: "userManageScope", label: "Manage users", short: "Manage users" },
];

function toScope(v: string | null | undefined): RbacScope {
  const s = String(v || "NONE").toUpperCase();
  return (["GLOBAL", "DEPT", "OWNED", "NONE"] as const).includes(s as RbacScope) ? (s as RbacScope) : "NONE";
}

function roleScopes(role: {
  view_scope: string | null;
  project_edit_scope: string | null;
  task_edit_scope: string | null;
  user_manage_scope: string | null;
}): Record<PermissionKey, RbacScope> {
  return {
    viewScope: toScope(role.view_scope),
    projectEditScope: toScope(role.project_edit_scope),
    taskEditScope: toScope(role.task_edit_scope),
    userManageScope: toScope(role.user_manage_scope),
  };
}

function ScopeBadge({ scope }: { scope: RbacScope }) {
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium ${SCOPE_STYLE[scope]}`}>
      {SCOPE_LABEL[scope]}
    </span>
  );
}

export default async function SettingsPage() {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/auth/signin");
  // บัญชีที่ยังไม่ active (pending / ไม่มีในระบบ) ห้ามดึงข้อมูล — layout แสดง popup แต่ page ยังรันและส่งข้อมูลออกไปได้
  if (!isActiveContext(ctx)) redirect("/");

  const perms = await getRolePermissions(ctx);
  const isUserAdmin = perms.userManageScope === "GLOBAL";
  const canViewAudit = await canViewAuditTrail(ctx);
  const canEditTemplates = await canManageTemplates(ctx);

  const [me, departments, assignableDepartments, adminUsers, lineStatusPair] = await Promise.all([
    prisma.user.findUnique({ where: { email: ctx.email.toLowerCase() } }),
    listAllDepartments(),
    isUserAdmin ? listAssignableDepartments() : Promise.resolve([]),
    isUserAdmin
      ? prisma.user.findMany({
          select: {
            id: true, name_th: true, name_en: true, email: true, position: true, role_system: true, department_id: true,
            line_account: { select: { display_name: true, suspended_at: true } },
          },
          orderBy: [{ department_id: "asc" }, { name_th: "asc" }],
        })
      : Promise.resolve([]),
    ctx.id
      ? Promise.all([
          prisma.lineAccount.findUnique({ where: { user_id: ctx.id } }).catch(() => null),
          prisma.lineLinkToken
            .findFirst({
              where: { user_id: ctx.id, used_at: null, expires_at: { gt: new Date() } },
              orderBy: { created_at: "desc" },
              select: { token: true, expires_at: true },
            })
            .catch(() => null),
        ])
      : Promise.resolve([null, null] as const),
  ]);

  const [lineAccount, activeLineToken] = lineStatusPair;

  const initialLineStatus: LineLinkStatus = {
    linked: Boolean(lineAccount?.line_user_id && !lineAccount.suspended_at),
    suspended: Boolean(lineAccount?.suspended_at),
    lineDisplayName: lineAccount?.display_name || null,
    linkedAt: lineAccount?.linked_at ? lineAccount.linked_at.toISOString() : null,
    oaBasicId: getLineOaBasicId(),
    lineLoginEnabled: isLineLoginConfigured(),
    activeToken: activeLineToken
      ? {
          token: activeLineToken.token,
          expiresAt: activeLineToken.expires_at.toISOString(),
        }
      : null,
  };

  const deptName =
    departments.find((d) => d.department_id === (me?.department_id || ctx.department))?.name ||
    me?.department_id ||
    "-";

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-700">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">Settings</h1>
        <p className="text-slate-500 text-sm">Your account, notifications and permissions</p>
      </div>

      <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <UserCircle2 className="w-5 h-5 text-emerald-600" /> My account
            </CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-[96px_1fr] gap-y-2 text-sm">
              <dt className="text-slate-500">Name</dt>
              <dd className="font-medium text-slate-800">{me?.name_th || ctx.name_th || "-"} {me?.name_en ? <span className="text-slate-500 font-normal">({me.name_en})</span> : null}</dd>
              <dt className="text-slate-500">Email</dt>
              <dd className="text-slate-800 break-all">{ctx.email}</dd>
              <dt className="text-slate-500">Position</dt>
              <dd className="text-slate-800">{me?.position || "-"}</dd>
              <dt className="text-slate-500">Department</dt>
              <dd className="text-slate-800">{deptName}</dd>
              <dt className="text-slate-500">Role</dt>
              <dd className="text-slate-800">{ctx.role_system || "member"}</dd>
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldCheck className="w-5 h-5 text-emerald-600" /> My permissions
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-slate-100 text-sm">
              {PERMISSION_ROWS.map((row) => (
                <li key={row.key} className="flex items-center justify-between gap-2 py-2">
                  <span className="text-slate-700">{row.label}</span>
                  <ScopeBadge scope={perms[row.key]} />
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-slate-400">
              If your permissions look wrong, contact an administrator. Role changes take effect within 5 minutes.
            </p>
          </CardContent>
        </Card>

        <Card className="md:col-span-2 xl:col-span-1">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Bell className="w-5 h-5 text-emerald-600" /> Notifications
            </CardTitle>
          </CardHeader>
          <CardContent>
            {me ? (
              <NotificationPrefs
                initial={{ digest_email: me.digest_email, digest_line: me.digest_line }}
                lineLinked={initialLineStatus.linked}
              />
            ) : (
              <p className="text-sm text-slate-400">User record not found</p>
            )}
          </CardContent>
        </Card>
      </div>

      {me && <LineConnectCard initialStatus={initialLineStatus} />}

      {isUserAdmin && (
        <section className="space-y-3">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-slate-900">
            <Settings2 className="w-5 h-5 text-emerald-600" /> Administration
          </h2>
          <AdminPanel
            myUserId={ctx.id}
            canViewAudit={canViewAudit}
            canManageLimits={canManageLimits(ctx)}
            users={adminUsers.map(({ line_account, ...u }) => ({
              ...u,
              line: line_account ? { display_name: line_account.display_name, suspended: Boolean(line_account.suspended_at) } : null,
            }))}
            departments={assignableDepartments.map((d) => ({
              department_id: d.department_id,
              label: departmentLabel(d),
            }))}
          />
        </section>
      )}

      {canEditTemplates && (
        <section className="space-y-3">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-slate-900">
            <LayoutTemplate className="w-5 h-5 text-emerald-600" /> Project templates
          </h2>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <TemplateManager />
          </div>
        </section>
      )}

      {!isUserAdmin && canViewAudit && (
        <section className="space-y-3">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-slate-900">
            <History className="w-5 h-5 text-emerald-600" /> Activity log
          </h2>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <ActivityLog />
          </div>
        </section>
      )}
    </div>
  );
}
