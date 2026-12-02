-- ปิดการเข้าถึงตารางผ่าน Supabase Data API (PostgREST / Realtime) ด้วย anon key
--
-- ปัญหา: anon key ถูกฝังใน JS bundle (ใครก็โหลดได้ ไม่ต้อง login) และตารางทุกตัวไม่ได้เปิด RLS
--        → ถ้า Data API เปิดอยู่ ใครก็อ่าน/เขียนทุกตารางได้ผ่าน https://<project>.supabase.co/rest/v1/...
-- แก้:   เปิด RLS ทุกตารางใน schema public (ไม่สร้าง policy = anon/authenticated เข้าไม่ได้)
--        + ถอนสิทธิ์ของ anon/authenticated ทั้งตารางปัจจุบันและตารางที่สร้างในอนาคต
--
-- แอปไม่กระทบ: Prisma ต่อด้วย user ที่เป็นเจ้าของตาราง (owner ข้าม RLS เมื่อไม่ได้ FORCE)
-- ด่านกันพลาด: ถ้า user ที่รัน migration ไม่ใช่เจ้าของตาราง และไม่มี BYPASSRLS/superuser
--              migration จะหยุด (RAISE EXCEPTION) ก่อนเปิด RLS — กันแอปอ่านข้อมูลตัวเองไม่ได้
--
-- ตรวจหลัง deploy (รันใน SQL editor):
--   SELECT tablename, rowsecurity FROM pg_tables WHERE schemaname = 'public' ORDER BY 1;
-- ย้อนกลับ (ไม่แนะนำ — จะกลับไปเปิดโล่ง):
--   ALTER TABLE public."<Table>" DISABLE ROW LEVEL SECURITY;   -- ทีละตาราง

DO $$
DECLARE
  t record;
  can_bypass boolean;
BEGIN
  SELECT (r.rolsuper OR r.rolbypassrls) INTO can_bypass FROM pg_roles r WHERE r.rolname = current_user;

  -- 1) ด่านกันพลาด: ต้องเป็นเจ้าของทุกตาราง หรือข้าม RLS ได้
  FOR t IN SELECT tablename, tableowner FROM pg_tables WHERE schemaname = 'public' LOOP
    IF t.tableowner <> current_user AND NOT COALESCE(can_bypass, false) THEN
      RAISE EXCEPTION
        'RLS migration stopped: table % is owned by % but migrations run as % (no BYPASSRLS). Enabling RLS would lock the app out.',
        t.tablename, t.tableowner, current_user;
    END IF;
  END LOOP;

  -- 2) เปิด RLS ทุกตาราง (รวม _prisma_migrations)
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;

  -- 3) ถอนสิทธิ์ของ role สาธารณะของ Supabase (มีเฉพาะบน Supabase — Postgres ปกติใน CI ข้ามไป)
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon';
    EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM authenticated';
    EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM authenticated';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM authenticated';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM authenticated';
  END IF;
END $$;
