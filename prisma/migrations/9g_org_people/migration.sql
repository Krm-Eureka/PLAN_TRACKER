-- ผังบุคลากร 4 ระดับ (Manager → Asst. Manager → Team Leader → Member) + หัวหน้าโดยตรง
-- ใช้แสดงผลเท่านั้น ไม่เกี่ยวกับสิทธิ์ (role_system) · คอลัมน์ใหม่ nullable/มี default — PG11+ ไม่เขียนทับทั้งตาราง

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "org_rank" TEXT NOT NULL DEFAULT 'MEMBER',
ADD COLUMN     "supervisor_id" TEXT;

-- CreateIndex
CREATE INDEX "User_supervisor_id_idx" ON "User"("supervisor_id");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_supervisor_id_fkey" FOREIGN KEY ("supervisor_id") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


ALTER TABLE "User" ADD CONSTRAINT "User_org_rank_check"
  CHECK ("org_rank" IN ('MANAGER', 'ASST_MANAGER', 'TEAM_LEADER', 'MEMBER'));
ALTER TABLE "User" ADD CONSTRAINT "User_supervisor_not_self_check"
  CHECK ("supervisor_id" IS NULL OR "supervisor_id" <> "id");

-- ห้ามวน: เดินขึ้นจากหัวหน้าใหม่ ถ้าเจอตัวเอง = วน (กติการะดับ/แผนกตรวจใน src/utils/orgPeople.ts)
CREATE OR REPLACE FUNCTION "user_no_supervisor_cycle"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.supervisor_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    WITH RECURSIVE up(uid, depth) AS (
      SELECT NEW.supervisor_id, 1
      UNION ALL
      SELECT u.supervisor_id, up.depth + 1
      FROM "User" u JOIN up ON u.id = up.uid
      WHERE u.supervisor_id IS NOT NULL AND up.depth < 100
    )
    SELECT 1 FROM up WHERE uid = NEW.id
  ) THEN
    RAISE EXCEPTION 'Supervisor cycle: % cannot report to %', NEW.id, NEW.supervisor_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "user_no_supervisor_cycle" ON "User";
CREATE TRIGGER "user_no_supervisor_cycle"
  BEFORE INSERT OR UPDATE OF "supervisor_id" ON "User"
  FOR EACH ROW EXECUTE FUNCTION "user_no_supervisor_cycle"();
