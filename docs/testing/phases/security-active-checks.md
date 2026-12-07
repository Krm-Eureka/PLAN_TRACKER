# Security fix 1 — inactive accounts, RBAC Reports, mail/chat/calendar hardening

## ที่มา
Security review (2026-12-07): proxy บล็อกบัญชีที่ไม่ active จากข้อมูลใน JWT (เก่าได้ ≤ 5 นาที) แต่หลาย route/หน้าเช็คแค่ "มี session/มี Google token" → บัญชีที่ถูกลดเป็น `pending` หรือถูกลบยังเรียก Google (Gmail/Chat/Calendar/People) แทนตัวเองได้ และหน้า dashboard ยังโหลดข้อมูลก่อน popup แจ้ง

## สิ่งที่แก้
### บัญชีที่ไม่ active
- `getSessionContext`: ไม่มีแถว User หรือ role ใน DB ไม่ active → `token: ""` (ไม่ส่ง Google token ต่อ)
- `isProjectManager`: บัญชีไม่ active → `false` เสมอ
- `denyInactive(ctx)` (`src/lib/adminGuard.ts`): ไม่มี session → 401, ไม่ active → 403 · ใช้ใน mail/send, mail/thread, chat/spaces, chat/spaces/create, chat/messages, calendar/events, people/search, issues, plans, plans/[id], join, leave, tasks/me, projects/next-code, users
- `createProjectIssue`: ไม่ active → 403 (กันทั้งเว็บและ LINE)
- หน้า dashboard (หน้าแรก, tasks, projects, projects/[id], issues, settings, weekly, timeline, reports): ไม่ active → `redirect("/")` / หน้าแรกไม่โหลดข้อมูล (popup เดิมยังแสดงจาก layout)

### Reports ตาม RBAC
- `canViewReports(ctx)` (`permissions.ts`): `view_scope GLOBAL` หรือ `project_edit_scope DEPT/GLOBAL` — แทนการเช็คชื่อ role `.includes("manager")` · ใช้ทั้งหน้า Reports และลิงก์ใน Sidebar (ส่งจาก layout ฝั่ง server)
- Production (2026-12-07): Admin, superAdmin, manager เห็นเหมือนเดิม · member ไม่เห็นเหมือนเดิม

### Mail / Chat / Calendar
- `src/utils/mime.ts`: Subject แบบ RFC 2047, ตรวจ PDF base64 (`%PDF`), ทำความสะอาดชื่อไฟล์ (fallback `report.pdf`), `multipart/mixed` เฉพาะเมื่อมีทั้ง PDF และชื่อไฟล์ · `googleMail.sendCleanReply` ใช้ตัวนี้
- `/api/mail/send`: Zod `mailSendPayload` ผ่าน `parseJson` · PDF ไม่ถูกต้อง → 400
- `EmailUpdateModal`: escape HTML ก่อนแปลงขึ้นบรรทัดเป็น `<br/>` (`src/utils/html.ts`)
- Zod: `chatSpaceCreatePayload` (`^(people|users)/[A-Za-z0-9._-]+$`), `notificationReadPayload` (PUT notifications), `calendarEventsQuery` (ปี 2000–2100, เดือน 1–12), `planPayload.duration_days` 1–365 วันเต็ม
- chat/spaces, chat/messages: error ไปหา client ผ่าน `safeErrorMessage`

### Cache / audit
- `invalidateProjectAccessCache()` หลัง DELETE project และ DELETE role
- `POST /api/customers/backfill` เมื่อ `apply === true` → audit `BACKFILL CUSTOMERS` (entity `customer`)

## ทดสอบ
| ระดับ | ไฟล์ | ครอบคลุม |
|---|---|---|
| Unit | `src/lib/__tests__/inactiveBypass.test.ts` | 18 handler: pending / ไม่มีแถว User → 403, ไม่มี session → 401 โดยไม่แตะ DB/Google · `denyInactive` · `canViewReports` ไม่ active |
| Unit | `src/lib/__tests__/permissions.test.ts` | token ถูกตัดเมื่อ pending/ไม่มี User · `isProjectManager` ไม่ active = false · `canViewReports` ตาม scope (ชื่อ role "project manager" ไม่ได้สิทธิ์) |
| Unit | `src/lib/__tests__/issueService.test.ts` | `createProjectIssue` ไม่ active → 403 ไม่สร้าง issue |
| Unit | `src/utils/__tests__/mime.test.ts` | RFC 2047 (ไทย, ≤75 ตัว, กัน CR/LF), PDF base64, ชื่อไฟล์, multipart เฉพาะมี PDF+ชื่อ, บรรทัด base64 ≤76, `textToHtml` |
| Unit | `src/lib/__tests__/mailSendRoute.test.ts` | Zod 400, PDF ปลอม 400, ชื่อไฟล์ถูกทำความสะอาด, fallback `report.pdf` |
| Unit | `src/lib/__tests__/securityValidation.test.ts` | targetUser, notifications PUT, ปฏิทิน, `duration_days`, mail payload |
| Unit | `src/lib/__tests__/cacheAndAudit.test.ts` | ลบ role/project ล้าง cache · backfill apply มี audit, preview ไม่มี |

## Rollback
Revert PR — ไม่มีการเปลี่ยน DB
