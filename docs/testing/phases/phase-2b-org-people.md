# Phase 2b — Org people tree (ranks & supervisors)

Branch `feat/org-people`. Migration `9g_org_people` (User.org_rank, User.supervisor_id, CHECKs, cycle trigger).
Org fields are display-only: they never feed RBAC (guard test in `src/utils/__tests__/personInitials.test.ts`).

## Rules
- Ranks: MANAGER → ASST_MANAGER → TEAM_LEADER → MEMBER. A supervisor must have a strictly higher rank (skipping levels is allowed).
- Same department scope only (nearest DEPARTMENT plus every TEAM under it); no self, no cycles (also enforced by a DB trigger).
- Moving a person to another department clears their supervisor and their reports' links (shown as "supervisor cleared" in the review).
- Reason is optional (`null` in the audit row when blank). Positions in the people view are always auto-laid out (not saved).

## Test cases
| ID | Level | Case | Expected | Status |
|---|---|---|---|---|
| OP-01 | DB (CI) | `scripts/db/test_user_supervisor.sql` | default MEMBER, bad rank / self / cycle rejected, deleting a supervisor sets NULL | CI |
| OP-02 | Unit | `orgPeople.test.ts` scope, supervisorProblem, validatePeople, detach, tree, rank counts | pass | Pass |
| OP-03 | Unit | `orgPeople.test.ts` layout: rank rows, left bus line, no overlaps, unassigned column, collapse | pass | Pass |
| OP-04 | Unit | `orgService.test.ts` view returns rank/supervisor + rank counts | pass | Pass |
| OP-05 | Unit | set_rank / set_supervisor write order (clear first, then set) + audit meta counts | pass | Pass |
| OP-06 | Unit | 422 for a lower-rank or cross-department supervisor, nothing written | pass | Pass |
| OP-07 | Unit | moving a supervisor to another department clears links (2 × supervisor_cleared) | pass | Pass |
| OP-08 | Unit | `GET /api/org/people/[id]` 401/403/404, no phone / role, active task count, pending visible to editors only | pass | Pass |
| OP-09 | Unit | `personInitials`; permissions files never reference org_rank / supervisor_id | pass | Pass |
| OP-10 | E2E | people view: capsules, drawer (read-only), list layout | visible | CI |
| OP-11 | E2E (CI) | edit: set rank + supervisor in the drawer, review counts, save, API shows values, restore | saved | CI |
| OP-12 | E2E | chart box "View people →" opens the people view | URL `view=people` | CI |
| OP-13 | Manual | mobile opens the list layout by default; drag from a supervisor's bottom dot / drop a card on a supervisor; invalid drop shows a toast; delete a line | works | UAT |
| OP-14 | Manual | export PNG/PDF from the people canvas | file downloads | UAT |
