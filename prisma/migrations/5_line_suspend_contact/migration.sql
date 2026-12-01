-- LINE access: suspend flag + contact-admin messages
ALTER TABLE "LineAccount" ADD COLUMN "suspended_at" TIMESTAMP(3);

CREATE TABLE "LineContact" (
    "id" TEXT NOT NULL,
    "line_user_id" TEXT NOT NULL,
    "display_name" TEXT,
    "user_id" TEXT,
    "message" TEXT,
    "status" TEXT NOT NULL DEFAULT 'waiting',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LineContact_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "LineContact_line_user_id_created_at_idx" ON "LineContact"("line_user_id", "created_at");
