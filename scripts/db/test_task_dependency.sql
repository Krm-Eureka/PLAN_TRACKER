-- CI check for migration 9h_task_dependencies (checks + guard trigger)
-- psql "$URL" -v ON_ERROR_STOP=1 -f scripts/db/test_task_dependency.sql — ROLLBACK ทุกครั้ง

BEGIN;

INSERT INTO "Project"(id, project_code, project_name, status, updated_at) VALUES
  ('ci-p1', 'CI-P1', 'CI project 1', 'In Progress', now()),
  ('ci-p2', 'CI-P2', 'CI project 2', 'In Progress', now());
INSERT INTO "Task"(id, project_id, task_name, status, updated_at) VALUES
  ('ci-t1', 'ci-p1', 'T1', 'To Do', now()),
  ('ci-t2', 'ci-p1', 'T2', 'To Do', now()),
  ('ci-t3', 'ci-p1', 'T3', 'To Do', now()),
  ('ci-x1', 'ci-p2', 'X1', 'To Do', now());

INSERT INTO "TaskDependency"(id, project_id, predecessor_id, successor_id, updated_at) VALUES
  ('ci-d1', 'ci-p1', 'ci-t1', 'ci-t2', now()),
  ('ci-d2', 'ci-p1', 'ci-t2', 'ci-t3', now());

DO $$
BEGIN
  IF (SELECT type || ':' || lag_days FROM "TaskDependency" WHERE id = 'ci-d1') <> 'FS:0' THEN
    RAISE EXCEPTION 'FAIL: defaults are not FS / 0';
  END IF;

  BEGIN
    INSERT INTO "TaskDependency"(id, project_id, predecessor_id, successor_id, updated_at) VALUES ('ci-bad', 'ci-p1', 'ci-t3', 'ci-t1', now());
    RAISE EXCEPTION 'FAIL: cycle t1 > t2 > t3 > t1 was allowed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  BEGIN
    UPDATE "TaskDependency" SET predecessor_id = 'ci-t3', successor_id = 'ci-t2' WHERE id = 'ci-d1';
    RAISE EXCEPTION 'FAIL: cycle by update was allowed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO "TaskDependency"(id, project_id, predecessor_id, successor_id, updated_at) VALUES ('ci-bad', 'ci-p1', 'ci-t1', 'ci-x1', now());
    RAISE EXCEPTION 'FAIL: cross-project dependency was allowed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO "TaskDependency"(id, project_id, predecessor_id, successor_id, updated_at) VALUES ('ci-bad', 'ci-p1', 'ci-t1', 'ci-t1', now());
    RAISE EXCEPTION 'FAIL: self dependency was allowed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO "TaskDependency"(id, project_id, predecessor_id, successor_id, type, updated_at) VALUES ('ci-bad', 'ci-p1', 'ci-t1', 'ci-t3', 'FF', now());
    RAISE EXCEPTION 'FAIL: type FF was allowed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO "TaskDependency"(id, project_id, predecessor_id, successor_id, lag_days, updated_at) VALUES ('ci-bad', 'ci-p1', 'ci-t1', 'ci-t3', 400, now());
    RAISE EXCEPTION 'FAIL: lag 400 was allowed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO "TaskDependency"(id, project_id, predecessor_id, successor_id, updated_at) VALUES ('ci-dup', 'ci-p1', 'ci-t1', 'ci-t2', now());
    RAISE EXCEPTION 'FAIL: duplicate pair was allowed';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  -- ลบงาน → dependency ที่ผูกอยู่ถูกลบตาม
  DELETE FROM "Task" WHERE id = 'ci-t2';
  IF EXISTS (SELECT 1 FROM "TaskDependency" WHERE id IN ('ci-d1', 'ci-d2')) THEN
    RAISE EXCEPTION 'FAIL: deleting a task did not delete its dependencies';
  END IF;

  IF NOT (SELECT relrowsecurity FROM pg_class WHERE relname = 'TaskDependency') THEN
    RAISE EXCEPTION 'FAIL: RLS is off on TaskDependency';
  END IF;
END $$;

ROLLBACK;
