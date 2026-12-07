# Phase 6 — Task dependencies (งานต้องรองานอื่น)

## สิ่งที่ทำ
- **Migration `9h_task_dependencies`** (ตารางใหม่เท่านั้น — ข้อมูลเดิมไม่เปลี่ยน)
  - ตาราง `TaskDependency`: `project_id`, `predecessor_id`, `successor_id`, `type` (`FS` | `SS`), `lag_days` (−30…365), `created_by` (FK User, SET NULL), UUIDv7, `@@unique(predecessor_id, successor_id)`
  - CHECK: type, ช่วง lag, ห้ามลิงก์ตัวเอง · trigger `task_dependency_guard()`: งานทั้งสองต้องอยู่โปรเจกต์เดียวกับแถว + ห้ามวน
  - ลบงาน → ลิงก์ถูกลบตาม (cascade) · เปิด RLS
  - Rollback: `DROP TABLE "TaskDependency"; DROP FUNCTION task_dependency_guard();`
- **Pure** `src/utils/taskDependencies.ts` — `earliestStart`, `dependencyProblem`, `findConflicts`, `cascadeDates` (Kahn topological, เลื่อนไปข้างหน้าเท่านั้น, คงระยะเวลางาน, ข้ามงานไม่มีวัน, งาน Done/Cancel ไม่ขยับและรายงานเป็น blocked, สูงสุด 400, `only` = เลื่อนเฉพาะงานที่ผู้ใช้เลือก)
- **Service** `src/lib/taskDependencyService.ts`
  - สร้าง/แก้/ลบลิงก์: ต้อง `canManageTask` ทั้งสองงาน (ผู้รับงานอย่างเดียวทำไม่ได้) · ตรวจซ้ำใน transaction + `pg_advisory_xact_lock` ต่อโปรเจกต์
  - Preview/Apply cascade: **งานที่ผูกไว้ไม่ขยับเองเด็ดขาด** — apply ต้องส่ง `only` (งานที่ผู้ใช้ติ๊ก ≥ 1) · server คำนวณใหม่ใต้ lock แล้วเทียบ `signature` → 409 ถ้าข้อมูลเปลี่ยน · 403 ถ้ามีงานที่ผู้ใช้แก้ไม่ได้ · 422 ถ้าเกิน 400
  - แก้เฉพาะ `start_date`/`due_date` แล้ว `updateProjectAndParentTasks` · ไม่แตะ baseline
  - `dependencyFlags` — ป้ายหน้า Tasks (query รวม 2 ครั้ง)
  - Audit `entity_type = "task"` ที่งานปลายทาง (ให้เห็นในประวัติงาน): `ADD/UPDATE/REMOVE TASK DEPENDENCY`, และ `SHIFT FOLLOWING TASKS` ที่งานต้นเรื่อง (before/after ทุกงานที่ขยับ)
- **API**
  - `GET /api/projects/:id/dependencies` → `{ dependencies, conflicts }`
  - `POST /api/tasks/dependencies` · `PATCH|DELETE /api/tasks/dependencies/:id` (`expected_updated_at` → 409)
  - `POST /api/tasks/dependencies/preview` · `POST /api/tasks/dependencies/cascade`
  - `PUT /api/tasks/dates` และ route แก้งานเดิม **ไม่เปลี่ยน**
- **UI**
  - ฟอร์มแก้งาน: แผง "Depends on" (เพิ่ม/เปลี่ยนชนิด/lag/ลบ, ซ่อนตัวเลือกที่ผิดกติกา, read-only เมื่อแก้ไม่ได้)
  - หลังบันทึกวันใหม่ (ฟอร์ม/ลาก Gantt): หน้าต่างแสดงงานที่รองานนี้และเริ่มเร็วเกินไป — checkbox ทุกงาน **ไม่ติ๊กไว้ก่อน** (Select all ได้) · ติ๊กแล้วเห็นวันใหม่ · ปุ่ม "Shift N selected" / "Keep all"
  - Gantt: ลูกศร (สวิตช์ `Links`), แท่งสีชมพูเมื่อเริ่มเร็วเกินไป, จำนวน conflict ใน legend, tooltip "Waits on" / "Starts too early"
  - หน้า Tasks: ป้าย `Waiting on N` / `Date conflict`

## ต่างจาก design ที่อนุมัติ
- Cascade ถามหลังบันทึกวันของงานแล้ว (ไม่มีปุ่ม Cancel ก่อนบันทึก) เพื่อไม่แก้ route วันที่เดิม
- (ผู้ใช้ขอเพิ่ม) งานที่ผูกไว้ไม่ขยับอัตโนมัติ — ผู้ใช้ติ๊กเลือกเองทีละงาน งานที่ไม่ได้เลือกอยู่ที่เดิมและงานถัดไปคิดจากวันเดิมของมัน
- Audit ใช้ entity `task` แทน entity ใหม่ เพื่อให้ประวัติอยู่หน้างาน
- Reschedule ทั้งโปรเจกต์เลื่อนทุกงานเท่ากัน จึงไม่เกิด conflict ใหม่ → ไม่เพิ่มคำเตือน

## ทดสอบ
| ระดับ | ไฟล์ | ครอบคลุม |
|---|---|---|
| Unit | `src/utils/__tests__/taskDependencies.test.ts` | FS/SS/lag, วน, parent-child, ซ้ำ, conflict, cascade หลายทาง/งานเสร็จ/ไม่มีวัน/เกินจำนวน (UTC + Bangkok) |
| Unit | `src/utils/__tests__/ganttDependencies.test.ts` | ลูกศรเฉพาะงานที่เห็น, ปิดลูกศร, สี conflict |
| Service/route | `src/lib/__tests__/taskDependencyService.test.ts` | 401/403/404/400/409/422, สิทธิ์ PM vs ผู้รับงาน, IDOR, lock + transaction, audit ครั้งเดียว, เลื่อนเฉพาะงานที่เลือก, ป้าย Tasks |
| DB (CI) | `scripts/db/test_task_dependency.sql` | default, วนจาก insert/update, ข้ามโปรเจกต์, ตัวเอง, type/lag ผิด, ซ้ำ, ลบงาน cascade, RLS |
| E2E | `tests/task-dependencies.spec.ts` | สัญญา API (400/422/404) + flow จริงใน CI: ลิงก์ → วน 422 → ไม่เลือก = ไม่ขยับ → เลือก C อย่างเดียว → อ่านวันกลับ → signature เก่า 409 → ป้าย Date conflict หน้า Tasks |

## ทดสอบมือบน preview/production หลัง deploy
1. เปิดงาน B → Depends on → เลือกงาน A (FS) → Add link → ลูกศรขึ้นบน Gantt
2. ลากงาน A ไปข้างหน้าจนชน B → หน้าต่างขึ้น, B ไม่ได้ติ๊ก (Shift ปิดอยู่) → ติ๊ก B → เห็นวันใหม่ → Shift 1 selected → B เลื่อน, ประวัติงาน A มี `SHIFT FOLLOWING TASKS`
3. ทำซ้ำแต่กด Keep all → B อยู่ที่เดิม เป็นสีชมพู + หน้า Tasks มีป้าย Date conflict

## Production
- snapshot ก่อน → รัน SQL ของ `9h_task_dependencies` ใน DO block เดียว (รวมแถว `_prisma_migrations`) → ตรวจด้วย verify query
- **apply migration ก่อน merge** (หน้า Tasks/Gantt query ตารางใหม่)
