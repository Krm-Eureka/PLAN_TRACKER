-- CI check for migration 8_audit_log_indexes (append-only Log)
-- รันหลัง prisma migrate deploy บน Postgres ของ CI:  psql "$URL" -v ON_ERROR_STOP=1 -f scripts/db/test_log_append_only.sql
-- ผ่าน = ไม่มี error; ล้ม = RAISE EXCEPTION 'FAIL: ...'
-- ทุกอย่างอยู่ใน transaction แล้ว ROLLBACK (ไม่ทิ้งข้อมูลไว้)

BEGIN;

INSERT INTO "Log"(id, action, user_name, user_email, created_at)
VALUES ('ci-new-log', 'CI TEST', 'ci', '', now() AT TIME ZONE 'UTC'),
       ('ci-old-log', 'CI TEST', 'ci', '', (now() AT TIME ZONE 'UTC') - interval '400 days');

DO $$
BEGIN
  BEGIN
    UPDATE "Log" SET action = 'TAMPERED' WHERE id = 'ci-new-log';
    RAISE EXCEPTION 'FAIL: UPDATE on Log was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    DELETE FROM "Log" WHERE id = 'ci-new-log';
    RAISE EXCEPTION 'FAIL: DELETE of a recent Log row was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  DELETE FROM "Log" WHERE id = 'ci-old-log';
  IF EXISTS (SELECT 1 FROM "Log" WHERE id = 'ci-old-log') THEN
    RAISE EXCEPTION 'FAIL: retention DELETE of an old Log row did not work';
  END IF;

  BEGIN
    TRUNCATE "Log";
    RAISE EXCEPTION 'FAIL: TRUNCATE on Log was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

ROLLBACK;
