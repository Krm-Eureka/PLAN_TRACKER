# Admin-editable limits + rate limiting

## สิ่งที่ทำ
- **Migration `9i_admin_limits`** (ตารางใหม่เท่านั้น — ข้อมูลเดิมไม่เปลี่ยน)
  - `AppLimit`: ค่าที่แอดมินแก้ (`key` unique, `value`, `window_sec`, `updated_by` FK User SET NULL) · CHECK `value >= 0`, `window_sec` NULL หรือ 1…86400
  - `RateLimitHit`: ตัวนับ fixed window (`bucket` = `<key>:<sha256(subject)[0..32]>`, `window_start`, `count`) · unique (bucket, window_start) · CHECK `count >= 1`
  - เปิด RLS ทั้งสองตาราง · UUIDv7
  - Rollback: `DROP TABLE "RateLimitHit"; DROP TABLE "AppLimit";` (โค้ดกลับไปใช้ค่าเริ่มต้นเองถ้าอ่านตารางไม่ได้)
  - **Production: applied 2026-12-07** (snapshot `db-backups/before_9i_20261207_150844.json` → single-statement apply → verify `1 | t | t | 0 | 0 | 2 | 1`, users/tasks ไม่เปลี่ยน)
- **ทะเบียน** `src/constants/limits.ts` (ค่าเริ่มต้น + min/max ทุกตัว) · **Pure** `src/utils/limits.ts`
- **Service** `src/lib/limitService.ts`
  - `getQuota`, `getRateRule` — cache 60 วินาทีต่อ instance, DB ล่ม = ค่าเริ่มต้น
  - `checkRateLimit` — upsert นับครั้งแบบ atomic (ใช้ร่วมกันทุก instance) · **fail-open** · ไม่เก็บ id/IP ตรง ๆ (sha256)
  - `listLimits` / `setLimit` / `resetLimit` — **Admin / Super Admin เท่านั้น** (`isAdminRole` + active) · ค่าเท่าค่าเริ่มต้น = ลบ override · audit `UPDATE LIMIT` (entity `system`, before/after, reason ไม่บังคับ)
  - `purgeRateLimitHits` — cron `cleanup-notifications` ลบตัวนับเก่ากว่า 1 วัน
- **Guard** `src/lib/rateLimitGuard.ts` — 429 + `Retry-After`, ข้อความไม่บอกตัวเลขเพดาน
- **API** `GET /api/admin/limits` · `PUT|DELETE /api/admin/limits/:key` (401/403/404/400)
- **UI** Settings › Administration › แท็บ **Limits** — แสดงเฉพาะ Admin/Super Admin (ผู้จัดการผู้ใช้ระดับ GLOBAL ที่ไม่ใช่แอดมินไม่เห็น) · แก้จำนวน + ช่วงเวลา (นาที), ค่าเริ่มต้น, ช่วงที่อนุญาต, Reset, เหตุผล, ใครแก้ล่าสุด

| กฎ | ค่าเริ่มต้น | นับต่อ | จุดที่ใช้ |
|---|---|---|---|
| `rate.mail_send` | 20 / 1 ชม. | คน | `POST /api/mail/send` |
| `rate.chat_send` | 30 / 10 นาที | คน | `POST /api/chat/messages`, `/api/chat/spaces/create` |
| `rate.issue_create` | 20 / 1 ชม. | คน | `createProjectIssue` (เว็บ + LINE รวมกัน; LINE ส่งซ้ำ messageId เดิมไม่นับ) |
| `rate.task_comment` | 60 / 10 นาที | คน | `POST /api/tasks/:id/comments` |
| `rate.activity_export` | 10 / 10 นาที | คน | `GET /api/admin/activity/export` |
| `rate.project_import` | 5 / 10 นาที | คน | `POST /api/projects/import` (นับเฉพาะ apply) |
| `rate.line_link` | 10 / 10 นาที | คน | `POST /api/line/link`, `GET /api/line/oauth/start` |
| `rate.line_oauth_callback` | 30 / 10 นาที | IP | `GET /api/line/oauth/callback` |
| `rate.line_webhook` | 60 / 1 นาที | บัญชี LINE | webhook (message/postback) — เตือน "ส่งถี่เกินไป" ครั้งเดียวต่อช่วง |
| `rate.search` | 120 / 1 นาที | คน | `/api/search`, `/api/people/search` |

| โควต้า | ค่าเริ่มต้น | ช่วง | แทนค่าคงที่เดิม |
|---|---|---|---|
| `quota.line_contact_daily` | 3 / 24 ชม. | 1–50 | `CONTACT_DAILY_LIMIT` |
| `quota.line_urgent_reserve_pct` | 20% | 0–90 | `URGENT_RESERVE_RATIO` (ยังเป็นค่าเริ่มต้นของ `canSpendQuota`) |
| `quota.saved_views_private` / `_org` | 30 / 50 | 1–200 / 1–500 | `SAVED_VIEW_*_LIMIT` |
| `quota.mail_max_recipients` | 30 | 1–100 | `MAX_RECIPIENTS` |
| `quota.project_import_rows` | 500 | 10–2000 | `MAX_ROWS` (Zod = 2000, route ตรวจค่าจริง → 400) |
| `quota.activity_export_rows` | 10,000 | 100–50,000 | `AUDIT_EXPORT_MAX_ROWS` |
| `quota.template_tasks` | 400 | 10–1000 | `TEMPLATE_TASK_LIMIT` (Zod = 1000, service ตรวจค่าจริง → 422) |

**เทมเพลตที่เกินเพดานใหม่:** ใช้สร้างโปรเจกต์ได้ตามเดิม · เปิดแก้ไขจะเห็นแถบ "Over the limit" และต้องตัดงานก่อนบันทึก · "Save as template" ใช้เพดานเดียวกัน

## ทดสอบ
| ระดับ | ไฟล์ | ครอบคลุม |
|---|---|---|
| Unit | `src/utils/__tests__/limits.test.ts` | ทะเบียน (key ไม่ซ้ำ, ค่าเริ่มต้นอยู่ในช่วง, window ≤ 24 ชม.), override/clamp, ตรวจค่าที่กรอก, fixed window + Retry-After, รูปแบบช่วงเวลา |
| Unit | `src/utils/__tests__/projectTemplates.test.ts` | เพดานงานเทมเพลตเป็นพารามิเตอร์ (ลดเหลือ 10) |
| Service/route | `src/lib/__tests__/limitService.test.ts` | ค่าเริ่มต้น/override/cache, DB ล่ม = ค่าเริ่มต้น, 429 + Retry-After ไม่บอกตัวเลข, เตือนครั้งแรกครั้งเดียว, hash subject, fail-open, purge, IP; 401/403 (รวม GLOBAL user-manager ที่ไม่ใช่แอดมิน, pending), 404/400, audit, reset |
| Service/route | `src/lib/__tests__/projectTemplateService.test.ts` | 422 เกินเพดานที่ตั้ง, 400 เกินเพดานระบบ, list ส่ง `task_limit` |
| DB (CI) | `scripts/db/test_admin_limits.sql` | upsert นับ 1→2→3 แถวเดียว, unique, CHECK, RLS |
| E2E (CI) | `tests/admin-limits.spec.ts` | list/validate, ลด `rate.activity_export` เป็น 1 → 429 + Retry-After → reset กลับค่าเริ่มต้น, แท็บ Limits ใน Settings |
