-- AlterTable
ALTER TABLE "User" ADD COLUMN     "digest_email" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "digest_line" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "customer_id" TEXT,
ADD COLUMN     "parent_project_id" TEXT;

-- AlterTable
ALTER TABLE "ProjectIssue" ADD COLUMN     "acknowledged_at" TIMESTAMP(3),
ADD COLUMN     "resolution_note" TEXT,
ADD COLUMN     "service_task_id" TEXT,
ADD COLUMN     "severity" TEXT NOT NULL DEFAULT 'normal';

-- CreateTable
CREATE TABLE "ProjectManager" (
    "project_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProjectManager_pkey" PRIMARY KEY ("project_id","user_id")
);

-- CreateTable
CREATE TABLE "DigestLog" (
    "id" TEXT NOT NULL,
    "digest_day" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "detail" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DigestLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Customer" (
    "id" TEXT NOT NULL,
    "name_en" TEXT,
    "name_th" TEXT,
    "short_name_en" TEXT,
    "short_name_th" TEXT,
    "normalized_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Customer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProjectManager_user_id_idx" ON "ProjectManager"("user_id");

-- CreateIndex
CREATE INDEX "DigestLog_created_at_idx" ON "DigestLog"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "DigestLog_digest_day_user_id_channel_key" ON "DigestLog"("digest_day", "user_id", "channel");

-- CreateIndex
CREATE UNIQUE INDEX "Customer_normalized_name_key" ON "Customer"("normalized_name");

-- CreateIndex
CREATE INDEX "Project_customer_id_idx" ON "Project"("customer_id");

-- CreateIndex
CREATE INDEX "Project_parent_project_id_idx" ON "Project"("parent_project_id");

-- CreateIndex
CREATE INDEX "ProjectIssue_created_at_idx" ON "ProjectIssue"("created_at");

-- AddForeignKey
ALTER TABLE "Project" ADD CONSTRAINT "Project_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Project" ADD CONSTRAINT "Project_parent_project_id_fkey" FOREIGN KEY ("parent_project_id") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectManager" ADD CONSTRAINT "ProjectManager_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectManager" ADD CONSTRAINT "ProjectManager_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DigestLog" ADD CONSTRAINT "DigestLog_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "GoogleCredential" (
    "user_email" TEXT NOT NULL,
    "refresh_token_enc" TEXT NOT NULL,
    "scope" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GoogleCredential_pkey" PRIMARY KEY ("user_email")
);

-- ---------------------------------------------------------------------------
-- Backfill (ข้อมูลเดิมไม่ถูกลบหรือแก้ — เพิ่มแถวในตารางใหม่เท่านั้น)
-- ---------------------------------------------------------------------------

-- ผู้รับผิดชอบหลักเดิม (Project.manager_id) → ProjectManager
INSERT INTO "ProjectManager" ("project_id", "user_id")
SELECT p."id", p."manager_id"
FROM "Project" p
JOIN "User" u ON u."id" = p."manager_id"
WHERE p."manager_id" IS NOT NULL
ON CONFLICT DO NOTHING;

-- แผนกเดิม (Project.department เป็นข้อความคั่นด้วยจุลภาค เก็บได้ทั้ง UUID / รหัส / ชื่อ)
-- → ProjectDepartment ผูกกับรหัสแผนกจริง ค่าที่จับคู่ไม่ได้จะไม่ถูกเพิ่ม (ดูรายงานในหน้า Settings)
INSERT INTO "ProjectDepartment" ("project_id", "department_id")
SELECT DISTINCT p."id", d."department_id"
FROM "Project" p
CROSS JOIN LATERAL unnest(string_to_array(COALESCE(p."department", ''), ',')) AS raw(val)
JOIN "Department" d
  ON lower(trim(raw.val)) IN (
       lower(d."id"),
       lower(d."department_id"),
       lower(d."name"),
       lower(COALESCE(d."department_name", ''))
     )
WHERE trim(raw.val) <> ''
ON CONFLICT DO NOTHING;
