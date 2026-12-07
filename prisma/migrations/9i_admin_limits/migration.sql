-- ค่าโควต้าที่แอดมินแก้ได้ (AppLimit) + ตัวนับ rate limit (RateLimitHit) — ตารางใหม่ ไม่แตะข้อมูลเดิม
-- Rollback: DROP TABLE "RateLimitHit"; DROP TABLE "AppLimit";

-- CreateTable
CREATE TABLE "AppLimit" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value" INTEGER NOT NULL,
    "window_sec" INTEGER,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AppLimit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RateLimitHit" (
    "id" TEXT NOT NULL,
    "bucket" TEXT NOT NULL,
    "window_start" TIMESTAMP(3) NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RateLimitHit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AppLimit_key_key" ON "AppLimit"("key");

-- CreateIndex
CREATE INDEX "AppLimit_updated_by_idx" ON "AppLimit"("updated_by");

-- CreateIndex
CREATE INDEX "RateLimitHit_window_start_idx" ON "RateLimitHit"("window_start");

-- CreateIndex
CREATE UNIQUE INDEX "RateLimitHit_bucket_window_start_key" ON "RateLimitHit"("bucket", "window_start");

-- AddForeignKey
ALTER TABLE "AppLimit" ADD CONSTRAINT "AppLimit_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "AppLimit" ADD CONSTRAINT "AppLimit_check" CHECK (
  "value" >= 0 AND
  ("window_sec" IS NULL OR "window_sec" BETWEEN 1 AND 86400)
);
ALTER TABLE "RateLimitHit" ADD CONSTRAINT "RateLimitHit_count_check" CHECK ("count" >= 1);

ALTER TABLE "AppLimit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RateLimitHit" ENABLE ROW LEVEL SECURITY;
