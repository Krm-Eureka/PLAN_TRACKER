-- สร้างตาราง TaskAssignee / PlanMember ใหม่ให้ตรงกับฟิลด์เดิม (Task.assignee_id, Plan.user_id + Plan.companions)
--
-- ทำไม: หลัง backfill ครั้งแรก แอปไม่เคยเขียนสองตารางนี้ ข้อมูลจึงค้าง (คนที่ถูกถอดแล้วยังอยู่ / คนใหม่ไม่มี)
--        ตั้งแต่ fix/phase1-authz แอป sync ให้ทุกครั้งที่เขียน — สคริปต์นี้ใช้ล้างข้อมูลค้างครั้งเดียวหลัง deploy
--
-- รันซ้ำได้ (ลบแล้วสร้างใหม่ใน transaction เดียว) ไม่แก้คอลัมน์เดิม
-- ซ้อมบน DB preview ก่อน แล้วค่อยรันบน production:
--   psql "<direct url>" -v ON_ERROR_STOP=1 -f scripts/db/resync_relations.sql
-- ตรวจผลด้วย scripts/db/verify_relations.sql

BEGIN;

-- 1) Task.assignee_id → TaskAssignee  (ค่าในสตริงเป็นได้ทั้ง user id และ email)
DELETE FROM "TaskAssignee";
INSERT INTO "TaskAssignee" (task_id, user_id)
SELECT DISTINCT t.id, u.id
FROM "Task" t
CROSS JOIN LATERAL unnest(string_to_array(COALESCE(t.assignee_id, ''), ',')) AS a(raw)
JOIN "User" u
  ON u.id = trim(a.raw)
  OR lower(u.email) = lower(trim(a.raw))
WHERE trim(a.raw) <> ''
ON CONFLICT DO NOTHING;

-- 2) Plan.user_id + Plan.companions → PlanMember  (เจ้าของแผนเป็นสมาชิกด้วย)
DELETE FROM "PlanMember";
INSERT INTO "PlanMember" (plan_id, user_id)
SELECT DISTINCT pl.id, u.id
FROM "Plan" pl
CROSS JOIN LATERAL unnest(string_to_array(COALESCE(pl.companions, ''), ',')) AS a(raw)
JOIN "User" u ON u.id = trim(a.raw) OR lower(u.email) = lower(trim(a.raw))
WHERE trim(a.raw) <> ''
ON CONFLICT DO NOTHING;

INSERT INTO "PlanMember" (plan_id, user_id)
SELECT pl.id, pl.user_id
FROM "Plan" pl
JOIN "User" u ON u.id = pl.user_id
ON CONFLICT DO NOTHING;

COMMIT;
