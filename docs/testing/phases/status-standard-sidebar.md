# Status standard + Sidebar sections

มาตรฐานการแสดงผลสถานะชุดเดียวทั้งระบบ + แก้ตัวเลขที่ไม่ตรงกันข้ามหน้า + จัดหมวด Sidebar · ไม่มีการเปลี่ยน DB / API

ข้อมูล production ตอนตรวจ (aggregate, read-only): สถานะทุกแถวเป็นค่ามาตรฐานอยู่แล้ว (Task: Done / In Progress / To Do / Cancel · Project: In Progress / Done / Planning · Issue: Closed / Open) → ไม่ต้อง backfill

## มาตรฐาน
แหล่งเดียว: `src/constants/statusTokens.ts` (ชื่อ ลำดับ สี Tailwind / hex / RGB สำหรับ PDF / ARGB สำหรับ Excel) · ไอคอน lucide: `src/components/shared/StatusBadge.tsx` (`StatusBadge`, `StatusIcon`, `STATUS_ICONS`) — ไม่ใช้ emoji

| สถานะ | โทน | ไอคอน |
|---|---|---|
| To Do / Planning | slate | `Circle` / `ClipboardList` |
| In Progress | blue | `CirclePlay` |
| Review | purple | `Eye` |
| On Hold | amber | `CirclePause` |
| Done / Resolved | emerald | `CircleCheck` |
| Cancel / Cancelled / Closed | slate อ่อน + ขอบเส้นประ | `CircleX` / `CircleSlash` |
| Overdue / Open | red | `TriangleAlert` / `CircleAlert` |

Overdue ใช้กับงานที่ยังไม่จบเท่านั้น (Done / Cancel / On Hold ไม่เป็น Overdue)

## สิ่งที่แก้
| # | จุด | เดิม | แก้ |
|---|---|---|---|
| S1–S2 | `utils/status.ts`, Kanban | คีย์ `Hold`, Cancel สีแดง | ดึงจาก tokens: `On Hold`, Cancel เทาอ่อน |
| S3 | Tasks ตัวกรองสถานะ | `Hold` / "Cancelled" | ชื่อมาตรฐาน + ไอคอน · URL `?status=Hold` เดิม (Saved View) ยังใช้ได้ |
| S4 | Dashboard StatCards | In Progress สีเหลือง | สีน้ำเงิน + ไอคอนสถานะ |
| S5 | Issue Log | In Progress สีเหลือง | สีน้ำเงิน |
| S6–S7 | Gantt (เว็บ / PDF / Excel) | To Do สีคราม, Review ไม่มีสี, To Do ใน PDF สีชมพู | tokens ทั้งหมด |
| S8 | Review | violet / purple ปนกัน | purple ทุกจุด |
| S9 | Team Calendar | "In progress", "In review", "Not started", sky / violet | ชื่อ/สีมาตรฐาน |
| S10 | Timeline | sky / rose, "On hold" | ชื่อ/สีมาตรฐาน |
| S11–S13 | Badge | To Do / Planning พื้นขาว, ขนาดไม่เท่ากัน | `StatusBadge` (md / sm) |
| S15 | Projects | แทนสถานะด้วย "OVER DUE" | สถานะจริง + ป้าย Overdue แยก (`_overdue`) |
| D1 | Reports กราฟวงกลม | งานเลยกำหนดนับซ้ำ, ไม่มี Cancel | 1 งาน = 1 ชิ้น (`taskStatusKey`), ผลรวม = จำนวนงาน |
| D2 | Reports แผนก | แผนกของตัวเองรวมหน่วยย่อย แต่ตาราง/`?dept=` ไม่รวม | รวมหน่วยย่อยทุกมุมมอง (`departmentScopeCodes`) · `?dept=<uuid>` แปลงเป็นรหัส |
| D3 | Reports การ์ด In Progress | ไม่บอกว่ารวม Review | ระบุ "incl. Review" (ตรงกับ Dashboard) |
| D4 | Timeline | Planning แสดงเป็น In progress | Planning แยก |
| D5 | Dashboard Department Projects | กรองด้วยสตริงตรงตัว, ไม่ตัด Cancelled, ป้าย "Urgent" | `isDoneStatus` / `isCancelStatus`, ป้าย Overdue มาตรฐาน |
| D6 | Dashboard Weekly Plans | สัปดาห์ตาม UTC (จันทร์ 00:00–06:59 ได้สัปดาห์ก่อน) | `bangkokWeekRange()` (`utils/week.ts`) |
| D7 | Excel Gantt | เทียบสตริงตรงตัว, Cancel/Review เป็นฟ้า | tokens + `isTaskOverdue` |
| D8 | Dashboard Needs Attention | ไม่เคยแสดงโปรเจกต์เลยกำหนด (เทียบ `'OVER DUE'`) | `isProjectOverdue()` · งานเลยกำหนดเปลี่ยนจากเหลืองเป็นแดง |
| D9 | Reports | นับโปรเจกต์ระบบ `NONE` (95 vs 94) | ตัด `NONE` ออก |
| D10 | PDF Performance Summary | Planning นับด้วย `isReviewStatus` (เป็น 0 เสมอ), งานเลยกำหนดนับซ้ำ | `projectStatusKey` / `taskStatusKey` |

## Sidebar
`src/components/layout/Sidebar.tsx` + `navSections.ts` (pure)
- Overview: Dashboard, Tasks & Workspace · Planning & Tracking: Projects, Timeline, Team Calendar, Issue Log · Organization & Insights: Org Chart, Reports (`canViewReports`) · Footer: Settings
- หัวข้อหมวดแสดงตลอด (พับไม่ได้) · ย่อ Sidebar → ซ่อนหัวข้อ ใช้เส้นคั่น `role="separator"` · ทุกลิงก์มี `title` ตอนย่อ
- หมวดที่ไม่มีเมนูให้เห็นจะไม่แสดง · `aria-current="page"` · Settings active ทั้ง `/settings` และ `/settings/...`

## ทดสอบ
| ระดับ | ไฟล์ | ครอบคลุม |
|---|---|---|
| Unit | `src/utils/__tests__/statusTokens.test.ts` | ค่ามาตรฐาน = `normalizeTaskStatus`, ค่าเก่า (Hold / Completed / Cancelled), Overdue exemption, ชิ้นกราฟรวม = ทั้งหมด, color matrix, `getStatusColor` / Kanban meta / PDF / Excel / Team Calendar ใช้ tokens เดียวกัน |
| Unit | `src/utils/__tests__/navSections.test.ts` | ซ่อน Reports แต่ Org Chart ยังอยู่, หมวดว่างไม่แสดง, active matching (`/`, `/projects/x`, `/settings/x`, `/projectsx`) |
| Unit | `src/utils/__tests__/week.test.ts` | `bangkokWeekRange` จันทร์ 00:30 ไทย (อาทิตย์ 17:30 UTC) / อาทิตย์ 23:59 ไทย |
| Manual (production, read-only) | Dashboard, Projects, Tasks, Timeline, Team Calendar, Issues, Reports, Sidebar | หลัง deploy: Needs Attention แสดงโปรเจกต์เลยกำหนด = หน้า Projects (10), Reports All = 94 โปรเจกต์, ผลรวมกราฟวงกลม = จำนวนงาน, Planning ใน Timeline เป็นเทา, Sidebar 3 หมวด + Settings |

รันทั้ง `TZ=UTC` และ `TZ=Asia/Bangkok` · E2E ที่ต้องใช้หลาย role (Sidebar ไม่มี Reports) ยังไม่มีบัญชีทดสอบแยก role ใน seed — ตรวจด้วย unit test ของ `visibleNavSections`

## Rollback
Revert PR (ไม่มี migration)
