# Security fix 2 — functional bugs (near-overdue, dashboard, search, reorder, plans, exports)

ต่อจาก `security-active-checks.md` (PR #46) · ไม่มีการเปลี่ยน DB

## สิ่งที่แก้
| จุด | ปัญหาเดิม | แก้ |
|---|---|---|
| `/api/notifications/near-overdue` | จัดกลุ่มด้วย `parent_task_id` แล้วลิงก์ `/projects/<id งานแม่>` (เปิดไม่ได้) | จัดกลุ่มด้วย `Task.project_id`, หาโปรเจกต์จาก id หรือ `project_code`, ลิงก์ `/projects/${encodeURIComponent(project.id)}` · หาไม่เจอ → `/tasks` (`utils/nearOverdue.ts`) |
| Dashboard | ดึงข้อมูลเมื่อ "มี Google token" · `deptMap` รู้จักแค่ uuid | `isActiveContext(session)` · map ทั้ง `id` และ `department_id` → ชื่อแผนก |
| Cache ของ Dashboard | `unstable_cache` (tags projects/tasks/plans/users/departments) ไม่เคยถูกล้าง → เห็นข้อมูลเก่า 30–300 วินาที | `invalidateDataCache()` (`lib/dataCache.ts`, `revalidateTag(tag, { expire: 0 })`) ในทุก route ที่เขียน project/task/plan/user/org และใน `updateProjectAndParentTasks` (ครอบคลุม LINE) |
| `/api/search` | ดึง 30/60 แถวล่าสุดของทั้งระบบแล้วค่อยกรองสิทธิ์ → คนที่เห็นน้อยค้นไม่เจอ | สิทธิ์อยู่ใน `where` ก่อน `take` (`lib/searchService.ts`) แล้วกรองซ้ำด้วยกฎเดิม · บัญชีไม่ active → 403 |
| `/api/tasks/reorder` | ใช้ `canEditTask` (ผู้รับงานจัดลำดับได้) · id ที่ไม่มีถูกข้ามการตรวจแล้ว 500 | `canManageTask` · id ซ้ำ → 400 · id ไม่มีจริง → 404 ก่อนเขียน |
| `PUT /api/plans/[id]` | ย้ายแผนไปผูก task ใหม่ แต่ไม่เพิ่มคนในแผนเป็นผู้รับผิดชอบ | `addTaskAssignees(task ใหม่, [เจ้าของ, ...ผู้ร่วม])` เหมือนตอนสร้าง |
| Weekly / Reports | ขอบเขต "แผนกของฉัน" ไม่รวมหน่วยย่อย | `myDepartmentScope(ctx)` (Reports: เฉพาะมุมมองแผนกของตัวเอง; แผนกที่เลือกดู = แผนกนั้น) |
| Projects / Project detail | `?page=0`, `-1`, `abc` → offset ติดลบ / NaN | `pageParam()` (`lib/paging.ts`) |
| Export Excel | ชื่องาน/ผู้รับผิดชอบที่ขึ้นต้น `= + - @` | ทุกเซลล์ข้อความผ่าน `spreadsheetText()` (`excelTaskRows`, Gantt Excel) |

## ทดสอบ
| ระดับ | ไฟล์ | ครอบคลุม |
|---|---|---|
| Unit | `src/utils/__tests__/functionalFixes.test.ts` | near-overdue (จัดกลุ่ม id/code, ลิงก์ encode, โปรเจกต์หาไม่เจอ), Excel formula injection, `pageParam`, `invalidateDataCache` |
| Unit | `src/lib/__tests__/functionalRoutes.test.ts` | search scope (GLOBAL / DEPT + หน่วยย่อย / OWNED / inactive) อยู่ใน where ก่อน take, ≤ 5 รายการ · reorder (canManageTask, 403, 404, 400, inactive) · plan PUT เปลี่ยน task → เพิ่มเจ้าของ + ผู้ร่วม |
| Unit | `src/lib/__tests__/permissions.test.ts` | `canViewReports` (Reports RBAC) |

ไม่มี unit test สำหรับหน้า Dashboard / Weekly / Reports (server component) — ตรวจด้วย typecheck + build และเปิดหน้าจริงหลัง deploy

## Rollback
Revert PR
