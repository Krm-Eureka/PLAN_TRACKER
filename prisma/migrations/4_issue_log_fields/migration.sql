-- Issue Log fields: activity (task), activity type, reporter LINE id, issue type, estimated delay, photo
ALTER TABLE "ProjectIssue"
  ADD COLUMN "task_id" TEXT,
  ADD COLUMN "activity_type" TEXT,
  ADD COLUMN "reporter_line_id" TEXT,
  ADD COLUMN "issue_type" TEXT,
  ADD COLUMN "estimated_delay_days" INTEGER,
  ADD COLUMN "photo_url" TEXT;

CREATE INDEX "ProjectIssue_task_id_idx" ON "ProjectIssue"("task_id");

ALTER TABLE "ProjectIssue"
  ADD CONSTRAINT "ProjectIssue_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "Task"("id") ON DELETE SET NULL ON UPDATE CASCADE;
