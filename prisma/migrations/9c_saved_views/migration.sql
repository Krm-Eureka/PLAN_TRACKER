-- Saved Views (เฟส 3): เพิ่มตารางใหม่อย่างเดียว ไม่แตะตารางเดิม
-- ชื่อ 9c เพื่อให้เรียงต่อจาก 9b ใน Prisma (เรียงตามตัวอักษร)
-- ใช้กับ production ได้ก่อน 9b (ไม่ขึ้นต่อกัน) — รัน SQL นี้แล้ว `prisma migrate resolve --applied 9c_saved_views`

-- CreateTable
CREATE TABLE "SavedView" (
    "id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "page" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "query" TEXT NOT NULL,
    "visibility" TEXT NOT NULL DEFAULT 'PRIVATE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SavedView_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SavedViewDefault" (
    "user_id" TEXT NOT NULL,
    "page" TEXT NOT NULL,
    "view_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SavedViewDefault_pkey" PRIMARY KEY ("user_id","page")
);

-- CreateIndex
CREATE INDEX "SavedView_page_visibility_idx" ON "SavedView"("page", "visibility");

-- CreateIndex
CREATE UNIQUE INDEX "SavedView_owner_id_page_name_key" ON "SavedView"("owner_id", "page", "name");

-- CreateIndex
CREATE INDEX "SavedViewDefault_view_id_idx" ON "SavedViewDefault"("view_id");

-- AddForeignKey
ALTER TABLE "SavedView" ADD CONSTRAINT "SavedView_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavedViewDefault" ADD CONSTRAINT "SavedViewDefault_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavedViewDefault" ADD CONSTRAINT "SavedViewDefault_view_id_fkey" FOREIGN KEY ("view_id") REFERENCES "SavedView"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- กันค่าผิดระดับ DB (service ตรวจก่อนแล้ว — นี่คือชั้นสุดท้าย)
ALTER TABLE "SavedView" ADD CONSTRAINT "SavedView_page_check"
  CHECK ("page" IN ('projects', 'tasks', 'issues', 'timeline', 'calendar', 'activity'));
ALTER TABLE "SavedView" ADD CONSTRAINT "SavedView_visibility_check"
  CHECK ("visibility" IN ('PRIVATE', 'ORG'));
ALTER TABLE "SavedView" ADD CONSTRAINT "SavedView_name_check"
  CHECK (length(btrim("name")) BETWEEN 1 AND 60);
ALTER TABLE "SavedView" ADD CONSTRAINT "SavedView_query_check"
  CHECK (length("query") <= 2000);
ALTER TABLE "SavedViewDefault" ADD CONSTRAINT "SavedViewDefault_page_check"
  CHECK ("page" IN ('projects', 'tasks', 'issues', 'timeline', 'calendar', 'activity'));

-- เหมือนตารางอื่นตั้งแต่ 7_enable_rls: ปิดการเข้าถึงผ่าน Supabase Data API (แอปต่อด้วยเจ้าของตาราง จึงไม่กระทบ)
ALTER TABLE "SavedView" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SavedViewDefault" ENABLE ROW LEVEL SECURITY;
