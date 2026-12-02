-- ผังองค์กร (เฟส 2a): ขยายตาราง Department เป็นต้นไม้ COMPANY > DIVISION > DEPARTMENT > TEAM
-- เพิ่มคอลัมน์อย่างเดียว ข้อมูลเดิมใช้ได้ทันที (ทุกแผนกเป็น DEPARTMENT, ไม่มีแม่, active)
-- ชื่อโฟลเดอร์ใช้ 9a/9b เพราะ Prisma เรียง migration ตามตัวอักษร ("10_" จะมาก่อน "1_")

-- AlterTable
ALTER TABLE "Department"
ADD COLUMN     "color" TEXT,
ADD COLUMN     "head_user_id" TEXT,
ADD COLUMN     "is_active" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "layout_x" DOUBLE PRECISION,
ADD COLUMN     "layout_y" DOUBLE PRECISION,
ADD COLUMN     "node_type" TEXT NOT NULL DEFAULT 'DEPARTMENT',
ADD COLUMN     "parent_department_id" TEXT,
ADD COLUMN     "sort_order" INTEGER NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX "Department_parent_department_id_idx" ON "Department"("parent_department_id");

-- CreateIndex
CREATE INDEX "Department_head_user_id_idx" ON "Department"("head_user_id");

-- AddForeignKey
ALTER TABLE "Department" ADD CONSTRAINT "Department_parent_department_id_fkey" FOREIGN KEY ("parent_department_id") REFERENCES "Department"("department_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Department" ADD CONSTRAINT "Department_head_user_id_fkey" FOREIGN KEY ("head_user_id") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- กันค่าผิดระดับ DB (service ตรวจก่อนแล้ว — นี่คือชั้นสุดท้าย)
ALTER TABLE "Department" ADD CONSTRAINT "Department_node_type_check"
  CHECK ("node_type" IN ('COMPANY', 'DIVISION', 'DEPARTMENT', 'TEAM'));
ALTER TABLE "Department" ADD CONSTRAINT "Department_parent_not_self_check"
  CHECK ("parent_department_id" IS NULL OR "parent_department_id" <> "department_id");

-- ห้ามวน: เดินขึ้นจากแม่ใหม่ ถ้าเจอตัวเอง = วน
CREATE OR REPLACE FUNCTION "department_no_cycle"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.parent_department_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    WITH RECURSIVE up(code, depth) AS (
      SELECT NEW.parent_department_id, 1
      UNION ALL
      SELECT d.parent_department_id, up.depth + 1
      FROM "Department" d JOIN up ON d.department_id = up.code
      WHERE d.parent_department_id IS NOT NULL AND up.depth < 100
    )
    SELECT 1 FROM up WHERE code = NEW.department_id
  ) THEN
    RAISE EXCEPTION 'Department hierarchy cycle: % cannot be under %', NEW.department_id, NEW.parent_department_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "department_no_cycle" ON "Department";
CREATE TRIGGER "department_no_cycle"
  BEFORE INSERT OR UPDATE OF "parent_department_id" ON "Department"
  FOR EACH ROW EXECUTE FUNCTION "department_no_cycle"();
