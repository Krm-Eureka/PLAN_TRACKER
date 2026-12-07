-- เฟส 6: ความสัมพันธ์ระหว่างงาน (FS/SS + lag วันปฏิทิน) — ตารางใหม่ ไม่แตะข้อมูลเดิม
-- Rollback: DROP TABLE "TaskDependency"; DROP FUNCTION "task_dependency_guard"();

-- CreateTable
CREATE TABLE "TaskDependency" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "predecessor_id" TEXT NOT NULL,
    "successor_id" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'FS',
    "lag_days" INTEGER NOT NULL DEFAULT 0,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TaskDependency_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TaskDependency_successor_id_idx" ON "TaskDependency"("successor_id");

-- CreateIndex
CREATE INDEX "TaskDependency_project_id_idx" ON "TaskDependency"("project_id");

-- CreateIndex
CREATE INDEX "TaskDependency_created_by_idx" ON "TaskDependency"("created_by");

-- CreateIndex
CREATE UNIQUE INDEX "TaskDependency_predecessor_id_successor_id_key" ON "TaskDependency"("predecessor_id", "successor_id");

-- AddForeignKey
ALTER TABLE "TaskDependency" ADD CONSTRAINT "TaskDependency_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskDependency" ADD CONSTRAINT "TaskDependency_predecessor_id_fkey" FOREIGN KEY ("predecessor_id") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskDependency" ADD CONSTRAINT "TaskDependency_successor_id_fkey" FOREIGN KEY ("successor_id") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskDependency" ADD CONSTRAINT "TaskDependency_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "TaskDependency" ADD CONSTRAINT "TaskDependency_check" CHECK (
  "type" IN ('FS', 'SS') AND
  "lag_days" BETWEEN -30 AND 365 AND
  "predecessor_id" <> "successor_id"
);

-- งานทั้งสองต้องอยู่โปรเจกต์ของ dependency และห้ามวน (เดินจากงานที่ต้องรอไปข้างหน้า ถ้าเจองานก่อน = วน)
CREATE OR REPLACE FUNCTION "task_dependency_guard"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT count(*) FROM "Task" WHERE id IN (NEW.predecessor_id, NEW.successor_id) AND project_id = NEW.project_id) <> 2 THEN
    RAISE EXCEPTION 'Task dependency must link two tasks of project %', NEW.project_id
      USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (
    WITH RECURSIVE down(tid, depth) AS (
      SELECT NEW.successor_id, 1
      UNION ALL
      SELECT d.successor_id, down.depth + 1
      FROM "TaskDependency" d JOIN down ON d.predecessor_id = down.tid
      WHERE d.id <> NEW.id AND down.depth < 1000
    )
    SELECT 1 FROM down WHERE tid = NEW.predecessor_id
  ) THEN
    RAISE EXCEPTION 'Task dependency cycle: % already depends on %', NEW.predecessor_id, NEW.successor_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "task_dependency_guard" ON "TaskDependency";
CREATE TRIGGER "task_dependency_guard"
  BEFORE INSERT OR UPDATE OF "predecessor_id", "successor_id", "project_id" ON "TaskDependency"
  FOR EACH ROW EXECUTE FUNCTION "task_dependency_guard"();

ALTER TABLE "TaskDependency" ENABLE ROW LEVEL SECURITY;
