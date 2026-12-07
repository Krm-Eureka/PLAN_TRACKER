# Feature roadmap (6 phases)

One phase = one `feat/*` branch = one PR. Each phase starts with a design the user approves (see CLAUDE.md §9).

| Phase | Feature | Status | PRs |
|---|---|---|---|
| 1 | Audit trail & live log tail | Done | #22, #24 |
| 2 | Company & department organization (org chart) | Done | #23, #26, #27, #29, #37 (DEPT scope covers sub-units) |
| 2b | Org people tree (ranks & supervisors, display only) | Done | #39 |
| 3 | Saved views & URL filters | Done | #30, #31 |
| 4 | Project templates | Done | #32, #33 |
| 5 | Baseline | Done | #38 |
| 6 | Task dependencies | Done | #40 |

## What was built vs. the original plan
- **Phase 3:** private and organization-wide saved views on Projects, Tasks, Issue Log, Timeline, Calendar and Activity log. No system preset views.
- **Phase 4:** templates use **calendar days** (user decision, no weekend skipping); one level of subtasks; up to 400 tasks per template by default (admins can change it in Settings › Limits); no seeded templates (people create them or save a project as a template); "Manage templates" is a per-role switch; templates can be turned off (`is_active`) or deleted.

## Phase 5 — Baseline (built)
- `Project.baseline_start_date / baseline_end_date / baseline_version / baseline_set_at / baseline_set_by`, `Task.baseline_start_date / baseline_due_date` (`YYYY-MM-DD` text with CHECK), table `ProjectBaseline` (history per version: dates, task count, reason, who). Task-level baseline keeps the latest version only.
- Save baseline / re-baseline (reason required) in one transaction; audited. Editing tasks, Gantt drag, reschedule and templates never change baseline values.
- Variance in calendar days (`src/utils/baseline.ts`); project header, Gantt baseline rows (toggle), tooltip, task variance; Projects filter "Behind baseline".

## Phase 6 — Task dependencies (built)
- Table `TaskDependency` (`FS | SS`, `lag_days` −30…365 calendar days), same project only, no self link, unique pair. A DB trigger blocks cycles and cross-project links; CHECK covers type/lag; RLS on.
- Links are edited in the task form ("Depends on"). Parent tasks can be linked except to their own subtasks. Templates do not store links.
- After saving new dates (task form or Gantt drag) a dialog lists the linked tasks that now start too early. Nothing moves on its own: the user ticks the tasks to shift (forward only; Done/Cancel tasks, undated tasks and baselines never move; max 400 moves). The server recomputes under a per-project advisory lock and returns 409 if the plan changed. One audit row `SHIFT FOLLOWING TASKS` on the changed task.
- Gantt arrows (toggle "Links"), conflict bars in rose, tooltip "Waits on" / "Starts too early". Tasks page badges "Waiting on N" / "Date conflict".
- Project reschedule shifts every task by the same number of days, so it cannot create new conflicts — no extra warning.

## Admin-editable limits & rate limiting (built)
- Admin / Super Admin edit every quota and rate limit in Settings › Administration › Limits (no code change; takes effect within ~60 s; audited `UPDATE LIMIT`). Details and defaults: `docs/testing/phases/admin-limits.md`.
- Rate limits use a Postgres fixed-window counter (`RateLimitHit`) shared by all Vercel instances; fail-open; 429 + `Retry-After`.

## Known gaps (separate tasks)
