# Test master plan

## Levels (every phase)
1. **Static:** `npm run lint`, `npm run typecheck`.
2. **Unit (pure):** `src/utils/**`, `src/constants/**` — Vitest, no DB. Date code runs under `TZ=UTC` and `TZ=Asia/Bangkok`; use `vi.useFakeTimers()` / `vi.setSystemTime()` for "today".
3. **Service & route:** `src/lib/__tests__/*.test.ts` with a mocked `@/lib/prisma` (`vi.hoisted` + `vi.mock`) and mocked `getSessionContext`. Cover 401 / pending 403 / role matrix / IDOR / 404 / validation / transaction failure / audit.
4. **E2E:** `tests/*.spec.ts` (Playwright). Read-only tests run everywhere; tests that write run only in CI (`test.skip(!process.env.CI)`) and clean up in `finally`.
5. **Manual UAT:** mobile layout, drag and drop, real LINE OA, cron jobs. Record results in the phase file.

## Environment
- CI (`.github/workflows/ci.yml`): `postgres:16` service → `prisma migrate deploy` → `scripts/db/test_log_append_only.sql`, `scripts/db/test_department_tree.sql` → `scripts/db/seed-e2e.sql` → build → Playwright (chromium).
- Seed: user `test-admin-id` (Super Admin, dept `dept-1`), projects `min-proj-1` (`MP-01`), `proj-min-99` (`MP-99`), tasks `min-task-1`, `task-min-88`.
- Test mode (`src/lib/testMode.ts`) signs every request in as `test-admin-id`. It also mocks `prisma.project.findMany` and `prisma.task.findMany/findUnique/findFirst/update/updateMany` (`src/lib/prisma.ts`), so E2E cannot read tasks back — check API responses and the UI, and test data details in Vitest.
- Never point tests at production. `.env` is production.

## Roles to cover
Roles live in the `Role` table (scopes `GLOBAL | DEPT | OWNED | NONE` for view / project edit / task edit). Production roles: Admin, superAdmin (admin), manager, member; new sign-ins are `pending`. Service tests build contexts like `{ id, email, department, role_system, isAdmin }` and set the role row the permission cache reads.

## Phase files
`docs/testing/phases/phase-<N>-<feature>.md` — test cases (ID, level, steps, expected, status) per phase.
