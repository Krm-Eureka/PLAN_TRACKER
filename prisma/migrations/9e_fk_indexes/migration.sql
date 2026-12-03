-- 9e: index ให้ foreign key ที่ query บ่อย (Postgres ไม่สร้าง index ให้ FK อัตโนมัติ)
-- เพิ่มอย่างเดียว ไม่แตะข้อมูล · rollback: DROP INDEX ตามชื่อด้านล่าง
CREATE INDEX IF NOT EXISTS "Task_project_id_idx" ON "Task"("project_id");
CREATE INDEX IF NOT EXISTS "Task_parent_task_id_idx" ON "Task"("parent_task_id");
CREATE INDEX IF NOT EXISTS "Plan_project_id_idx" ON "Plan"("project_id");
CREATE INDEX IF NOT EXISTS "Plan_user_id_idx" ON "Plan"("user_id");
CREATE INDEX IF NOT EXISTS "Plan_task_id_idx" ON "Plan"("task_id");
CREATE INDEX IF NOT EXISTS "Notification_user_id_idx" ON "Notification"("user_id");
CREATE INDEX IF NOT EXISTS "TaskComment_task_id_idx" ON "TaskComment"("task_id");
CREATE INDEX IF NOT EXISTS "TaskComment_user_id_idx" ON "TaskComment"("user_id");
