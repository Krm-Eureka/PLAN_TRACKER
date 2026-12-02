-- CI check for migration 9a_org_structure (Department tree guards)
-- psql "$URL" -v ON_ERROR_STOP=1 -f scripts/db/test_department_tree.sql — ROLLBACK ทุกครั้ง

BEGIN;

INSERT INTO "Department"(id, department_id, name, updated_at) VALUES
  ('ci-a', 'ci-a', 'CI A', now()),
  ('ci-b', 'ci-b', 'CI B', now()),
  ('ci-c', 'ci-c', 'CI C', now());

UPDATE "Department" SET parent_department_id = 'ci-a' WHERE department_id = 'ci-b';
UPDATE "Department" SET parent_department_id = 'ci-b' WHERE department_id = 'ci-c';

DO $$
BEGIN
  BEGIN
    UPDATE "Department" SET parent_department_id = 'ci-c' WHERE department_id = 'ci-a';
    RAISE EXCEPTION 'FAIL: cycle A > B > C > A was allowed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  BEGIN
    UPDATE "Department" SET parent_department_id = 'ci-a' WHERE department_id = 'ci-a';
    RAISE EXCEPTION 'FAIL: self parent was allowed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  BEGIN
    UPDATE "Department" SET node_type = 'GROUP' WHERE department_id = 'ci-a';
    RAISE EXCEPTION 'FAIL: unknown node_type was allowed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  BEGIN
    DELETE FROM "Department" WHERE department_id = 'ci-a';
    RAISE EXCEPTION 'FAIL: deleting a parent with children was allowed';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
END $$;

ROLLBACK;
