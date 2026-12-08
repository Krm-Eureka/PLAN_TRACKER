@AGENTS.md

# CLAUDE.md — it-tracker (Eureka Automation project tracker)

Permanent rules for every session. Details live in `docs/` (linked below) to keep this file short.
**Read the real code before designing or editing. Never guess file, field or function names.**

## 1. Language
- Explain, design and report to the user in **Thai**. Code comments: Thai.
- Code, file/table/API names, **web UI text**, commit messages and PR text: **English**.
- LINE OA replies to users: **Thai** (`src/lib/lineCommands.ts`, `src/lib/line.ts`).

## 2. Context
Internal project/task tracker for Eureka Automation (SI: Mechatronics, Robotics, AI, Smart Logistics; ISO 9001:2015), used by every department, with a LINE OA for field engineers. Work types: Custom Machines (SPM/OEM), Robotic Workcell, Smart Logistics, Service/Retrofit (linked via `parent_project_id`). Project code = 2-digit year + type letters + number (`26M030`, `src/utils/projectCode.ts`).

## 3. Stack (see `package.json`)
Next.js 16 App Router · React 19 · Tailwind 4 · Base UI/shadcn · lucide-react · recharts · sonner · @hello-pangea/dnd · gantt-task-react 0.3.9 (patched) · @xyflow/react (org chart) · NextAuth v4 (Google) · Zod 4 · Axios · Prisma 7 + `@prisma/adapter-pg` · Supabase Postgres (+ Realtime for comments only) · jsPDF/autotable · ExcelJS · html-to-image · googleapis · LINE Messaging/Login · Vercel `sin1` + Cron (`vercel.json`) · GitHub Actions (`.github/workflows/ci.yml`) · Vitest · Playwright.

Hard rules:
1. **Next 16:** read `node_modules/next/dist/docs/` before using an API you are unsure of (see AGENTS.md). Use `src/proxy.ts` (not `middleware.ts`); always `await params` / `searchParams`.
2. **gantt-task-react:** do not upgrade or change anything touched by `patches/gantt-task-react+0.3.9.patch` without reading the patch. `postinstall` runs `patch-package`.
3. **New npm package:** must support React 19 + Next 16 and pass `npm audit --omit=dev --audit-level=high` (what CI runs). Ask before adding one.
4. **Strict TS:** no new `any` / `@ts-nocheck` without a written reason. Prisma types come from `@prisma/client`.
5. **Time zone:** business dates are `Asia/Bangkok`. Use `src/utils/date.ts` (`todayBangkok`, `ymdInBangkok`, `addDaysYMD`, `diffDaysYMD`, `bangkokDayBoundary`) and `src/utils/week.ts`. Vercel cron schedules are UTC (`0 19 * * *` = 02:00 Bangkok).

## 4. Commands
```bash
npm run lint         # eslint
npm run typecheck    # tsc --noEmit
npm test             # vitest (src/**/*.test.ts); also run with TZ=UTC and TZ=Asia/Bangkok for date code
npm run build        # prisma generate && next build
npm run test:e2e     # playwright (CI: ephemeral postgres:16 + migrate deploy + scripts/db/seed-e2e.sql)
npm run docs:core    # regenerate docs/it-tracker-core-files.md (never edit that file by hand); CI fails if it is stale (--check)
```
E2E that writes data runs **only in CI** (`test.skip(!process.env.CI, …)`) and must clean up after itself. Test session = Super Admin `test-admin-id` (`src/lib/testMode.ts`). E2E reads and writes the real (seeded) database — no Prisma mocks. **Test mode refuses to start unless `SUPABASE_POSTGRES_PRISMA_URL` points to localhost** (it bypasses login), so local E2E needs a local Postgres (`scripts/db/README.md`). Seed rows used by specs live in `scripts/db/seed-e2e.sql`.

## 5. Database & production safety
- `.env` points to **production**. Never run `prisma migrate dev`, `db push`, `migrate reset` or `migrate deploy` from this machine.
- Production migrations are applied by hand, only with the user's explicit approval: snapshot first (`../db-backups/`), run the migration SQL in one transaction, then `prisma migrate resolve --applied <name>`. Runbook: `scripts/db/README.md`.
- Read-only checks on production print **aggregates only** — no personal data, no connection strings.
- New tables: app-generated **UUIDv7** (`uuid` v7) `id`, `created_at`, `updated_at`, and `ENABLE ROW LEVEL SECURITY` in the migration. Exception: `TaskComment` keeps `@default(uuid())`.
- Expand → backfill → contract. New columns nullable or defaulted; no drop/rename without a rollback plan in the design.
- Legacy debt to respect:
  - `start_date`, `end_date`, `due_date`, `percent_complete`, `progress` on Project/Task/Plan are **strings** (`YYYY-MM-DD` / numeric text). Validate with `isValidDateStr`, `zDate`, `zPercentStr`.
  - Dual sources must stay in sync: `Task.assignee_id/assignee_name` ↔ `TaskAssignee`, `Plan.companions` ↔ `PlanMember`, `Project.manager_id` (= first manager, `null` when none) ↔ `ProjectManager`, `Project.department` ↔ `ProjectDepartment`. Use `src/lib/assignmentSync.ts` and `src/lib/projectRelations.ts`.
  - Task status is free text: always go through `normalizeTaskStatus()` (`src/constants/status.ts`).

## 6. Layers (DRY)
| Layer | Where | Does | Must not |
|---|---|---|---|
| Page | `src/app/(dashboard)/**/page.tsx` | load data, compose feature components | long business logic / huge JSX |
| Feature UI | `src/components/<module>/` | render + interaction | fetch/transform logic, god components |
| Shared UI | `src/components/shared/`, `src/components/ui/` | reused components | — |
| Hooks | `src/hooks/` | reusable client state (URL sync, debounce, polling) | permission checks, secrets |
| Route | `src/app/api/**/route.ts` | session → RBAC → Zod (`parseJson`/`parseQuery`) → service → response | long Prisma queries, transactions, business rules |
| Service | `src/lib/*Service.ts`, `permissions.ts`, `logger.ts` | business rules, transactions, audit, LINE/Google | React/DOM, `NextRequest`/`NextResponse` |
| Pure | `src/utils/`, `src/constants/`, `src/types/` | pure functions, shared types/constants | Prisma, `fetch`, side effects |

Zod schemas live in `src/lib/validation.ts`. Client API calls use `src/lib/axios.ts` (`api`) or `src/services/api.ts`. Older routes still hold logic inline — move it to a service when you touch it substantially.
Before creating anything, search the registry (§10) and `src/lib`, `src/utils`, `src/constants`, `src/hooks`, `src/components/{shared,ui}`. Extract once something is used in 2+ places. Use Prisma `select` on list pages, no queries in loops, check indexes for new filters. Complex views need loading/empty/error + retry; guard forms against double submit.
**Forms:** mark required fields with `<RequiredMark />` (red `*`, `src/components/ui/RequiredMark.tsx`), keep the submit button disabled while `hasBlank(...)` (`src/utils/required.ts`) is true and show `<RequiredHint />` next to it. The server still validates with Zod.

## 7. Security
1. Google sign-in limited to the company domain (fail-closed, `isAllowedGoogleSignIn`). New users are `pending` and blocked from pages and APIs except contacting an admin.
2. Every API route: `getSessionContext()` → `isActiveContext()` (or `denyInactive(ctx)`; dashboard pages `redirect("/")`) → permission helper from `src/lib/permissions.ts` (`GLOBAL | DEPT | OWNED | NONE`) for lists **and** single resources (IDOR). Visibility rule: everyone sees projects they manage and tasks/projects they are assigned to, whatever the view scope (`NONE` included); `DEPT` adds the work of their department **and every unit below it** in the org tree (`myDepartmentScope`, `departmentScopeCodes`); `GLOBAL` sees all (`src/lib/projectAccessCore.ts`). Admin check only via `isAdminRole()` (`src/lib/roles.ts`) — never `.includes("admin")`.
3. Role and suspension are read fresh from the DB (cached ≤ short TTL in `permissions.ts`), not trusted from the JWT. `pending`, scope `NONE` or a suspended LINE account (`isUserLineSuspended`) blocks LINE commands, postbacks, linking and notifications.
4. RLS deny-by-default on every table (anon key exists for Realtime). The admin live log tail uses authenticated polling (`/api/admin/activity`, `useLiveTail`) — never Supabase Realtime on `Log`.
5. Zod on every input (no mass assignment). Errors to clients via `safeErrorMessage()` (`src/lib/apiError.ts`) — no Prisma errors or table names. CSV/Excel export through `src/utils/csvSafe.ts`. Links via `src/lib/safeLink.ts`. Mail headers via `validateHeaderFields`. LINE webhook signature: `verifyLineSignature` (timing-safe). Cron: `CRON_SECRET`. No secrets in `NEXT_PUBLIC_*`.
6. Secrets: never print or copy values from `.env*` or `VERCEL_RECOVERY.MD`.
7. Transport: the app verifies the Supabase DB certificate (`src/lib/dbTls.ts`, Supabase Root CA in `constants/supabaseCa.ts`; Supabase "Enforce SSL" is on) — never set `rejectUnauthorized: false` or `NODE_TLS_REJECT_UNAUTHORIZED`. Every outbound call has a timeout: Google APIs via `google` from `@/lib/googleClient`, axios/fetch with `OUTBOUND_TIMEOUT_MS` (`constants/http.ts`).

## 8. Audit trail
- `Log` is append-only (DB trigger, checked in CI). Only the retention cron deletes (`ACTIVITY_LOG_RETENTION_DAYS`, default 365).
- Write with `audit(ctx, { action, entity_type, entity_id, project_id?, label, details })` from `src/lib/logger.ts`: details v2 = `before`, `after`, `changed_fields`, `reason`, `meta`. `reason` is required for permission changes (org chart changes: optional, stored as `null` when blank), re-baseline, LINE suspension, delete/cancel. Sensitive values are masked by `maskSensitive` — never log tokens, passwords, cookies, Google credentials or secrets.
- Entities: `src/constants/audit.ts` (`LOG_ENTITIES`). Multi-table writes in one `prisma.$transaction`. Prefer soft deactivate (`is_active = false`, status `Cancel`) for new business records; existing hard deletes (admin project delete, templates, saved views) are audited.

## 9. Workflow (every phase / change request)
1. **Read & impact:** schema + production data, permissions (scope rules), audit, LINE / cron / gantt, reusable code (§10). Report code-quality findings separately.
2. **Design & approval gate — no code before the user approves:** file & layer map; DB/API/security design (Prisma diff, Zod, API contract, RBAC matrix, edge cases, rollback); test plan (`docs/testing/phases/phase-<N>-<feature>.md`).
3. **Implement** on `feat/<name>` — one phase = one branch = one PR. Tests per the plan. Update `scripts/db/seed-e2e.sql` if needed.
4. **Definition of Done** (before saying done / opening a PR):
   - [ ] lint, typecheck, test (UTC + Bangkok), build, E2E for the phase
   - [ ] no stray `console.log`, no new `any` / `@ts-nocheck`
   - [ ] security checklist: session, RBAC, IDOR, Zod, no error leak, audit, RLS
   - [ ] `docs/testing/phases/phase-<N>-*.md` updated
   - [ ] **If you added/moved/deleted files in `src/`, or changed `package.json`, `prisma/schema.prisma`, permissions/log/core services: run `npm run docs:core` and update §10 below.** Add new core services to `CORE_FILES` in `scripts/docs/gen-core-files.mjs`.

Ask before adding features the user did not request. Testing details: `docs/testing/TEST_MASTER_PLAN.md`. Phase roadmap and status: `docs/roadmap.md`.

## 10. Shared modules registry
Full source of core files: `docs/it-tracker-core-files.md` (generated).

**Services (`src/lib/`)**
- Access: `permissions.ts` (`myDepartmentScope`, `getSessionContext`, `isActiveContext`, `getRolePermissions`, `canViewProject`, `canEditProject`, `canEditTask`, `canManageTask`, `isTaskAssignee`, `filterByDepartment`, `filterProjectsByDepartment`, `getProjectAccess`, `canManageTemplates`, `canShareSavedViews`, `canViewReports`, `isProjectManager`, `invalidateProjectAccessCache`), `projectAccessCore.ts` (pure scope rules, `resolveDepartmentCodes`), `roles.ts` (`isAdminRole`, `isPendingRole`, `isActiveAccount`), `adminGuard.ts` (`requireUserAdmin`, `requireAuditViewer`, `denyInactive` → 401/403), `planAccess.ts`, `taskEditRules.ts`
- Audit: `logger.ts` (`audit`, `logActivity`, `changedFields`), `auditLogService.ts` (list/tail/export/entity history)
- Domain: `taskStatusService.ts`, `taskUpdater.ts` (`updateProjectAndParentTasks`), `issueService.ts`, `orgService.ts`, `departmentService.ts`, `savedViewService.ts`, `projectTemplateService.ts`, `baselineService.ts` (only writer of `baseline_*`), `taskDependencyService.ts` (links, cascade preview/apply under a per-project advisory lock, Tasks page flags; audits as entity `task`), `dashboardService.ts`, `projectRelations.ts`, `assignmentSync.ts`, `taskAssignees.ts`, `projectSummary.ts`
- Limits: `limitService.ts` (`getQuota`, `getRateRule`, `checkRateLimit` fail-open, admin-only `listLimits`/`setLimit`/`resetLimit` → audit `UPDATE LIMIT`, `purgeRateLimitHits`), `rateLimitGuard.ts` (`enforceRateLimit` → 429 + `Retry-After`, `clientIp`). Never hardcode a quota: add it to `constants/limits.ts` and read it with `getQuota`
- Cache: `dataCache.ts` (`invalidateDataCache(...tags)` after writing projects/tasks/plans/users/departments — the dashboard's `unstable_cache` tags)
- Search: `searchService.ts` (`searchScope` = RBAC in the DB `where` before `take`, `searchVisible`)
- Infra: `prisma.ts`, `dbTls.ts` (`dbSsl`, `dbConnectionString`), `googleClient.ts` (googleapis with timeout), `validation.ts` (all Zod payloads, `parseJson`, `parseQuery`), `apiError.ts`, `paging.ts` (`parsePaging`, `pageParam`), `serialize.ts` (`apiDate`, `serializeTask/Project/Issue/Plan`), `publicUser.ts`, `safeLink.ts`, `securityHeaders.ts`, `axios.ts`, `stubs/awsClientS3.ts` (Turbopack `resolveAlias` target for the unused S3 `require` inside unzipper ≥ 0.12, overridden under exceljs in `package.json`)
- LINE / mail / Google: `line.ts`, `lineCommands.ts`, `lineAccess.ts`, `lineOAuth.ts`, `lineQuota.ts`, `issueDigest.ts`, `issueNotifyJob.ts`, `issueRecipients.ts`, `systemMail.ts`, `googleMail.ts`, `googleCredential.ts`, `mailHeaders.ts`, `notifyFlags.ts`

**Pure utils & constants**
- Dates: `utils/date.ts`, `utils/week.ts` (`isValidDateStr`, `todayStr`, ISO weeks, `bangkokWeekRange`)
- Status/progress: `constants/status.ts`, `utils/status.ts` (progress, overdue, `deriveProjectStatus`), `constants/statusTokens.ts` (**the only source of status names, order and colors** — Tailwind classes, hex, PDF RGB, Excel ARGB; `taskStatusKey`, `projectStatusKey`, `issueStatusKey`, `anyStatusKey`, `statusRgb`). Never hardcode a status color or label in a component
- Audit/export: `utils/auditDiff.ts`, `utils/auditExport.ts`, `utils/csvSafe.ts`, `utils/sensitive.ts`, `utils/cursor.ts`, `utils/export.ts` (`excelTaskRows`), `utils/exportGanttExcel.ts`, `utils/exportGanttPDF.ts`
- Graph/tree: `utils/graph.ts` (`wouldCreateCycle`, `findCycle`, `findCycleInEdges`, `descendantsOf`), `utils/taskTree.ts`, `utils/taskOrder.ts`, `utils/reorder.ts`
- Org: `utils/orgChanges.ts` (incl. `set_rank`/`set_supervisor` ops), `utils/orgLayout.ts`, `utils/orgPeople.ts` (department scope, supervisor rules, people tree, rank counts), `utils/orgPeopleLayout.ts` (people layout + bus line), `constants/org.ts` (ranks, `ORG_RANK_STYLE`). `org_rank`/`supervisor_id` are display-only — never use them for access
- Filters/views: `utils/urlFilters.ts`, `utils/savedViews.ts`, `constants/savedViews.ts`
- Templates: `utils/projectTemplates.ts`, `constants/projectTemplates.ts`
- Limits: `constants/limits.ts` (registry `RATE_LIMITS`, `QUOTAS`, `QUOTA_HARD_MAX` for Zod), `utils/limits.ts` (`effectiveLimit`, `limitInputProblem`, `windowStart`, `retryAfterSec`, `formatWindow`)
- Dependencies: `utils/taskDependencies.ts` (`earliestStart`, `dependencyProblem`, `findConflicts`, `cascadeDates`), `utils/ganttDependencies.ts` (`withDependencyLinks`), `constants/taskDependencies.ts` (types, lag range, DTOs)
- Baseline: `utils/baseline.ts` (`taskVariance`, `isBehindBaseline`, `formatVarianceDays`), `utils/ganttBaseline.ts` (Gantt baseline rows, `isBaselineRowId`), `constants/baseline.ts`
- Notifications: `utils/nearOverdue.ts` (`buildNearOverdueNotifications`)
- Mail/HTML: `utils/mime.ts` (`encodeMimeHeader`, `normalizePdfBase64`, `sanitizePdfFilename`, `buildMimeMessage`), `utils/html.ts` (`escapeHtml`, `textToHtml`)
- HTTP/TLS: `constants/http.ts` (`OUTBOUND_TIMEOUT_MS`), `constants/supabaseCa.ts` (`SUPABASE_ROOT_CA_2021`, expires 2031-04-26)
- Other: `utils/projectCode.ts`, `utils/gantt.ts`, `utils/weeklyBoard.ts`, `utils/dashboardStats.ts`, `utils/calendarLayers.ts`, `utils/customerName.ts`, `utils/personName.ts`, `utils/recipients.ts`, `utils/mentions.ts`, `utils/sheetImport.ts`, `utils/apiErrorMessage.ts`, `utils/toast.ts`, `constants/{taskTypes,phaseTags,issues,issueTypes,audit}.ts`

**Hooks & shared UI**
- Hooks: `useUrlFilters`, `useDebouncedText`, `useSavedViews`, `useLiveTail`, `useOrgDraft`, `useProjectTemplates`, `useBaselineHistory`, `useEscapeToClose`, `useGanttScrollSync`, `useTaskDependencies`
- Org people UI: `components/org/people/{PeopleCanvas,PersonCapsule,PersonAvatar,BusEdge,PersonDrawer,PeopleList,UnassignedPanel}.tsx`; initials via `personInitials` (`utils/personName.ts`)
- Dependencies UI: `components/dependencies/{DependencyEditor,DependencyBadges}.tsx`, `useCascadePrompt.tsx` (shift-following-tasks modal after a date save)
- Settings: `components/settings/LimitsManager.tsx` (Limits tab, Admin / Super Admin only)
- Layout: `components/layout/Sidebar.tsx` (menu sections) + `navSections.ts` (`visibleNavSections`, `activeNavHref`)
- Shared: `components/shared/{AuditHistory,DiffViewer,SavedViewsMenu,StatusBadge}.tsx` (`StatusBadge` / `StatusIcon` = status badge with lucide icon, no emoji), `components/baseline/ProjectBaselineControl.tsx`; UI: `components/ui/{DateInput,Pagination,RecipientInput,button,card,badge,avatar,dropdown-menu,sheet}.tsx`
- Modals inside the `MoreActions` menu must use `createPortal(…, document.body)`.

**Test utilities** — none shared yet. Create `src/test/factories/`, `src/test/helpers/` (role sessions, Prisma mock, Bangkok time) and `tests/fixtures/`, `tests/pages/` when a second test needs the same setup, then list them here.
