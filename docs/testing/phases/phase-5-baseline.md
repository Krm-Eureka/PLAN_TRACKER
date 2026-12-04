# Phase 5 — Baseline (แผนที่ตกลงไว้)

## สิ่งที่ทำ
- **Migration `9f_baseline`** (เพิ่มคอลัมน์ nullable/มี default เท่านั้น — ข้อมูลเดิมไม่เปลี่ยน)
  - `Project`: `baseline_start_date`, `baseline_end_date`, `baseline_version` (0 = ยังไม่ตั้ง), `baseline_set_at`, `baseline_set_by` (FK User, SET NULL)
  - `Task`: `baseline_start_date`, `baseline_due_date` — เก็บเฉพาะเวอร์ชันล่าสุด
  - ตารางใหม่ `ProjectBaseline` — ประวัติทุกเวอร์ชันระดับโปรเจกต์ (`@@unique(project_id, version)`), CHECK รูปแบบวันที่/ความยาวเหตุผล, เปิด RLS
- **Service** `src/lib/baselineService.ts` — ที่เดียวที่เขียน `baseline_*`
  - Save baseline: คนที่ `canEditProject`; ครั้งแรกไม่ต้องมีเหตุผล
  - Re-baseline: ต้องมีเหตุผล ≥ 5 ตัวอักษร (422) · กดพร้อมกัน → 409 (อัปเดตแบบมีเงื่อนไขที่เวอร์ชัน + unique)
  - ทำใน transaction เดียว: เวอร์ชันโปรเจกต์ → คัดลอกวันของทุกงาน (`UPDATE ... substring`) → แถวประวัติ; ล้ม = ไม่ audit
  - Audit `SET BASELINE` / `REBASELINE` พร้อม before/after + เหตุผล
- **API** `GET|POST /api/projects/:id/baseline`
- **UI**
  - หัวหน้าโปรเจกต์: ป้าย `Baseline vN · Finish +Xd` (แดงเมื่อช้ากว่า) → หน้าต่างบันทึก + ประวัติ
  - Gantt: สวิตช์ `Baseline` (แสดงเมื่อมี baseline) → แถวสีเทาใต้แต่ละงาน, tooltip บอกวัน baseline และ variance; ระหว่างเปิดปิดการลากเรียงลำดับ, แถว baseline แก้/ลาก/เปิดไม่ได้
  - Projects: ปุ่มกรอง `Behind baseline` (`?baseline=behind`, บันทึกใน Saved View ได้) — เฉพาะโปรเจกต์ที่เห็นรายละเอียด
- Variance นับเป็นวันปฏิทิน: บวก = ช้ากว่า baseline (`src/utils/baseline.ts`)

## ทดสอบ
| ระดับ | ไฟล์ | ครอบคลุม |
|---|---|---|
| Unit | `src/utils/__tests__/baseline.test.ts` | variance งาน/โปรเจกต์, ข้ามเดือน/ปี, ไม่มีวัน |
| Unit | `src/utils/__tests__/ganttBaseline.test.ts` | แถว baseline, ลำดับ, parent link |
| Service/route | `src/lib/__tests__/baselineService.test.ts` | 401/403/404/409/422, เหตุผล, transaction, audit, ประวัติ |
| Guard | `src/lib/__tests__/baselineGuards.test.ts` | เฉพาะ baselineService เขียน `baseline_*`; payload งาน/โปรเจกต์ไม่มี field baseline |
| E2E (CI) | `tests/baseline.spec.ts` | สร้าง → v1 → re-baseline ไม่มีเหตุผล 422 → v2 → ประวัติ → UI |

## Production
- ต้อง snapshot ก่อน แล้ว apply `9f_baseline` ใน transaction เดียว + `prisma migrate resolve --applied 9f_baseline` (รออนุมัติ)
- ก่อน apply โค้ดหน้า Projects/โปรเจกต์จะ error เพราะ select คอลัมน์ใหม่ → **apply migration ก่อน merge**
