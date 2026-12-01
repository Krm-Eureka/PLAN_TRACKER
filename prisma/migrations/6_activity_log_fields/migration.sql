-- Activity log: actor, entity, details, source
ALTER TABLE "Log"
  ADD COLUMN "actor_id" TEXT,
  ADD COLUMN "entity_type" TEXT,
  ADD COLUMN "entity_id" TEXT,
  ADD COLUMN "details" JSONB,
  ADD COLUMN "source" TEXT;

CREATE INDEX "Log_created_at_idx" ON "Log"("created_at");
CREATE INDEX "Log_actor_id_idx" ON "Log"("actor_id");
CREATE INDEX "Log_entity_type_entity_id_idx" ON "Log"("entity_type", "entity_id");
