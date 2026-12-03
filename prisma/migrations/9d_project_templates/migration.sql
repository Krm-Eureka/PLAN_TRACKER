-- Project Templates (เฟส 4): เพิ่มตารางใหม่ 2 ตาราง + คอลัมน์สิทธิ์ใน Role (ไม่แก้ข้อมูลเดิมอื่น)
-- ใช้กับ production ได้ก่อน 9b (ไม่ขึ้นต่อกัน) — รัน SQL นี้แล้ว `prisma migrate resolve --applied 9d_project_templates`

-- AlterTable
ALTER TABLE "Role" ADD COLUMN     "can_manage_templates" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "ProjectTemplate" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_key" TEXT NOT NULL,
    "description" TEXT,
    "project_type" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectTemplateTask" (
    "id" TEXT NOT NULL,
    "template_id" TEXT NOT NULL,
    "parent_id" TEXT,
    "sort_order" INTEGER NOT NULL,
    "task_name" TEXT NOT NULL,
    "description" TEXT,
    "priority" TEXT,
    "task_type" TEXT,
    "phase_tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "start_offset_days" INTEGER NOT NULL DEFAULT 0,
    "duration_days" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectTemplateTask_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProjectTemplate_name_key_key" ON "ProjectTemplate"("name_key");

-- CreateIndex
CREATE INDEX "ProjectTemplate_is_active_project_type_idx" ON "ProjectTemplate"("is_active", "project_type");

-- CreateIndex
CREATE INDEX "ProjectTemplateTask_template_id_sort_order_idx" ON "ProjectTemplateTask"("template_id", "sort_order");

-- CreateIndex
CREATE INDEX "ProjectTemplateTask_parent_id_idx" ON "ProjectTemplateTask"("parent_id");

-- AddForeignKey
ALTER TABLE "ProjectTemplate" ADD CONSTRAINT "ProjectTemplate_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectTemplateTask" ADD CONSTRAINT "ProjectTemplateTask_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "ProjectTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectTemplateTask" ADD CONSTRAINT "ProjectTemplateTask_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "ProjectTemplateTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- จุดเริ่มต้นของสิทธิ์: role ที่แก้โปรเจกต์ได้ทั้งองค์กร (GLOBAL) จัดการเทมเพลตได้ — แอดมินปรับต่อ role ได้ภายหลัง
UPDATE "Role" SET "can_manage_templates" = true WHERE upper(coalesce("project_edit_scope", '')) = 'GLOBAL';

-- กันค่าผิดระดับ DB (service ตรวจก่อนแล้ว — นี่คือชั้นสุดท้าย)
ALTER TABLE "ProjectTemplate" ADD CONSTRAINT "ProjectTemplate_name_check"
  CHECK (length(btrim("name")) BETWEEN 1 AND 100);
ALTER TABLE "ProjectTemplate" ADD CONSTRAINT "ProjectTemplate_name_key_check"
  CHECK ("name_key" = lower(btrim("name")));
ALTER TABLE "ProjectTemplateTask" ADD CONSTRAINT "ProjectTemplateTask_name_check"
  CHECK (length(btrim("task_name")) BETWEEN 1 AND 300);
ALTER TABLE "ProjectTemplateTask" ADD CONSTRAINT "ProjectTemplateTask_days_check"
  CHECK ("start_offset_days" BETWEEN 0 AND 3650 AND "duration_days" BETWEEN 1 AND 3650);
ALTER TABLE "ProjectTemplateTask" ADD CONSTRAINT "ProjectTemplateTask_not_own_parent_check"
  CHECK ("parent_id" IS NULL OR "parent_id" <> "id");

-- RLS เหมือนทุกตาราง (migration 7): ปิดการเข้าถึงผ่าน Supabase API, แอปเข้าผ่าน Prisma (owner)
ALTER TABLE "ProjectTemplate" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProjectTemplateTask" ENABLE ROW LEVEL SECURITY;
