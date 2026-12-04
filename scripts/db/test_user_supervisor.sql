-- CI check for migration 9g_org_people (User supervisor guards)
-- psql "$URL" -v ON_ERROR_STOP=1 -f scripts/db/test_user_supervisor.sql — ROLLBACK ทุกครั้ง

BEGIN;

INSERT INTO "User"(id, emp_id, name_th, name_en, email, updated_at) VALUES
  ('ci-u1', 'ci-u1', 'CI 1', 'CI 1', 'ci-u1@example.test', now()),
  ('ci-u2', 'ci-u2', 'CI 2', 'CI 2', 'ci-u2@example.test', now()),
  ('ci-u3', 'ci-u3', 'CI 3', 'CI 3', 'ci-u3@example.test', now());

UPDATE "User" SET supervisor_id = 'ci-u1' WHERE id = 'ci-u2';
UPDATE "User" SET supervisor_id = 'ci-u2' WHERE id = 'ci-u3';

DO $$
BEGIN
  IF (SELECT org_rank FROM "User" WHERE id = 'ci-u1') <> 'MEMBER' THEN
    RAISE EXCEPTION 'FAIL: org_rank default is not MEMBER';
  END IF;

  BEGIN
    UPDATE "User" SET supervisor_id = 'ci-u3' WHERE id = 'ci-u1';
    RAISE EXCEPTION 'FAIL: cycle 1 > 2 > 3 > 1 was allowed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  BEGIN
    UPDATE "User" SET supervisor_id = 'ci-u1' WHERE id = 'ci-u1';
    RAISE EXCEPTION 'FAIL: self supervisor was allowed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  BEGIN
    UPDATE "User" SET org_rank = 'CEO' WHERE id = 'ci-u1';
    RAISE EXCEPTION 'FAIL: unknown org_rank was allowed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- ลบหัวหน้า → ลูกน้องหลุดเป็น null (ไม่ลบตาม)
  DELETE FROM "User" WHERE id = 'ci-u2';
  IF (SELECT supervisor_id FROM "User" WHERE id = 'ci-u3') IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL: deleting a supervisor did not clear supervisor_id';
  END IF;
END $$;

ROLLBACK;
