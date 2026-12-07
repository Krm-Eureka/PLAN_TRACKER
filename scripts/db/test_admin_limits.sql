-- CI check for migration 9i_admin_limits (AppLimit checks + atomic RateLimitHit counter)
-- psql "$URL" -v ON_ERROR_STOP=1 -f scripts/db/test_admin_limits.sql — ROLLBACK ทุกครั้ง

BEGIN;

-- ตัวนับ: upsert คำสั่งเดียวกับ src/lib/limitService.ts → 1, 2, 3
DO $$
DECLARE n int;
BEGIN
  FOR i IN 1..3 LOOP
    INSERT INTO "RateLimitHit"(id, bucket, window_start, count, updated_at)
    VALUES ('ci-h' || i, 'rate.test:abc', '2027-01-01 00:00:00', 1, now())
    ON CONFLICT (bucket, window_start) DO UPDATE SET count = "RateLimitHit".count + 1, updated_at = now()
    RETURNING count INTO n;
    IF n <> i THEN RAISE EXCEPTION 'counter expected %, got %', i, n; END IF;
  END LOOP;
  IF (SELECT count(*) FROM "RateLimitHit" WHERE bucket = 'rate.test:abc') <> 1 THEN
    RAISE EXCEPTION 'one row per bucket and window';
  END IF;
END $$;

-- AppLimit: key ซ้ำไม่ได้, ค่าติดลบ/ช่วงเวลาผิดไม่ได้
INSERT INTO "AppLimit"(id, key, value, window_sec, updated_at) VALUES ('ci-l1', 'rate.test', 5, 60, now());
DO $$
BEGIN
  BEGIN
    INSERT INTO "AppLimit"(id, key, value, updated_at) VALUES ('ci-l2', 'rate.test', 1, now());
    RAISE EXCEPTION 'duplicate key accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO "AppLimit"(id, key, value, updated_at) VALUES ('ci-l3', 'quota.neg', -1, now());
    RAISE EXCEPTION 'negative value accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO "AppLimit"(id, key, value, window_sec, updated_at) VALUES ('ci-l4', 'rate.bad', 1, 0, now());
    RAISE EXCEPTION 'zero window accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public."AppLimit"'::regclass)
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public."RateLimitHit"'::regclass) THEN
    RAISE EXCEPTION 'RLS must be on';
  END IF;
END $$;

ROLLBACK;
