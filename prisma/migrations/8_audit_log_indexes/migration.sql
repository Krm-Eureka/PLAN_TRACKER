-- Audit Trail (เฟส 1)
-- 1) Index สำหรับค้นหาย้อนหลัง 1 ปีแบบ keyset cursor (created_at DESC, id DESC) และตัวกรองหลัก
-- 2) Append-only: ห้าม UPDATE ทุกกรณี / ห้าม DELETE แถวที่อายุยังไม่ถึง 30 วัน / ห้าม TRUNCATE
--    cron retention (/api/cron/cleanup-notifications) ลบแถวเก่ากว่า ACTIVITY_LOG_RETENTION_DAYS (ขั้นต่ำ 30) ได้ตามเดิม
--    ข้อมูลเดิมไม่ถูกแก้ — เพิ่มแค่ index และ trigger

-- DropIndex
DROP INDEX IF EXISTS "Log_created_at_idx";

-- DropIndex
DROP INDEX IF EXISTS "Log_actor_id_idx";

-- DropIndex
DROP INDEX IF EXISTS "Log_entity_type_entity_id_idx";

-- CreateIndex
CREATE INDEX "Log_created_at_id_idx" ON "Log"("created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "Log_entity_type_entity_id_created_at_idx" ON "Log"("entity_type", "entity_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "Log_project_id_created_at_idx" ON "Log"("project_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "Log_actor_id_created_at_idx" ON "Log"("actor_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "Log_source_created_at_idx" ON "Log"("source", "created_at" DESC);

-- Append-only guard
-- created_at เป็น timestamp (ไม่มี time zone) ที่ Prisma เก็บเป็นเวลา UTC
CREATE OR REPLACE FUNCTION "log_append_only"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Log is append-only: UPDATE is not allowed (id=%)', OLD.id
      USING ERRCODE = 'insufficient_privilege';
  ELSIF TG_OP = 'DELETE' THEN
    IF OLD.created_at >= (now() AT TIME ZONE 'UTC') - interval '30 days' THEN
      RAISE EXCEPTION 'Log is append-only: rows younger than 30 days cannot be deleted (id=%)', OLD.id
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN OLD;
  ELSIF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'Log is append-only: TRUNCATE is not allowed'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS "log_append_only_row" ON "Log";
CREATE TRIGGER "log_append_only_row"
  BEFORE UPDATE OR DELETE ON "Log"
  FOR EACH ROW EXECUTE FUNCTION "log_append_only"();

DROP TRIGGER IF EXISTS "log_append_only_truncate" ON "Log";
CREATE TRIGGER "log_append_only_truncate"
  BEFORE TRUNCATE ON "Log"
  FOR EACH STATEMENT EXECUTE FUNCTION "log_append_only"();
