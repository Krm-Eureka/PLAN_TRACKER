-- เฟส 5: Baseline (แผนที่ตกลงไว้) — คอลัมน์ใหม่ทั้งหมด nullable/มีค่า default ข้อมูลเดิมไม่เปลี่ยน
-- Project.baseline_* = เวอร์ชันล่าสุด, Task.baseline_* = วันของงานในเวอร์ชันล่าสุด, ProjectBaseline = ประวัติทุกเวอร์ชัน

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "baseline_end_date" TEXT,
ADD COLUMN     "baseline_set_at" TIMESTAMP(3),
ADD COLUMN     "baseline_set_by" TEXT,
ADD COLUMN     "baseline_start_date" TEXT,
ADD COLUMN     "baseline_version" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "baseline_due_date" TEXT,
ADD COLUMN     "baseline_start_date" TEXT;

-- CreateTable
CREATE TABLE "ProjectBaseline" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "start_date" TEXT,
    "end_date" TEXT,
    "task_count" INTEGER NOT NULL DEFAULT 0,
    "reason" TEXT,
    "set_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectBaseline_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProjectBaseline_set_by_idx" ON "ProjectBaseline"("set_by");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectBaseline_project_id_version_key" ON "ProjectBaseline"("project_id", "version");

-- AddForeignKey
ALTER TABLE "Project" ADD CONSTRAINT "Project_baseline_set_by_fkey" FOREIGN KEY ("baseline_set_by") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectBaseline" ADD CONSTRAINT "ProjectBaseline_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectBaseline" ADD CONSTRAINT "ProjectBaseline_set_by_fkey" FOREIGN KEY ("set_by") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- รูปแบบวันที่ต้องเป็น YYYY-MM-DD (หรือ null) และ reason ยาวไม่เกิน 500
ALTER TABLE "Project" ADD CONSTRAINT "Project_baseline_dates_check" CHECK (
  ("baseline_start_date" IS NULL OR "baseline_start_date" ~ '^\d{4}-\d{2}-\d{2}$') AND
  ("baseline_end_date" IS NULL OR "baseline_end_date" ~ '^\d{4}-\d{2}-\d{2}$') AND
  "baseline_version" >= 0
);
ALTER TABLE "Task" ADD CONSTRAINT "Task_baseline_dates_check" CHECK (
  ("baseline_start_date" IS NULL OR "baseline_start_date" ~ '^\d{4}-\d{2}-\d{2}$') AND
  ("baseline_due_date" IS NULL OR "baseline_due_date" ~ '^\d{4}-\d{2}-\d{2}$')
);
ALTER TABLE "ProjectBaseline" ADD CONSTRAINT "ProjectBaseline_check" CHECK (
  "version" >= 1 AND "task_count" >= 0 AND
  ("start_date" IS NULL OR "start_date" ~ '^\d{4}-\d{2}-\d{2}$') AND
  ("end_date" IS NULL OR "end_date" ~ '^\d{4}-\d{2}-\d{2}$') AND
  ("reason" IS NULL OR length("reason") <= 500)
);

-- เหมือนตารางอื่นตั้งแต่ 7_enable_rls: ปิดการเข้าถึงผ่าน Supabase Data API
ALTER TABLE "ProjectBaseline" ENABLE ROW LEVEL SECURITY;
