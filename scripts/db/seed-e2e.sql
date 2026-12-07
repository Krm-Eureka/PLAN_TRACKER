-- ข้อมูลสำหรับ E2E ใน CI เท่านั้น (Postgres ชั่วคราวใน GitHub Actions)
-- E2E อ่าน/เขียนฐานข้อมูลนี้จริง (ไม่มี mock แล้ว) — ชื่อ/รหัสด้านล่างถูกอ้างใน tests/*.spec.ts
-- แก้ชื่อ/รหัสต้องแก้ spec ที่อ้างด้วย

INSERT INTO "Role"(id, role_name, view_scope, project_edit_scope, task_edit_scope, user_manage_scope, updated_at) VALUES
  ('e2e-role-admin',   'admin',   'GLOBAL', 'GLOBAL', 'GLOBAL', 'GLOBAL', now()),
  ('e2e-role-member',  'member',  'OWNED',  'OWNED',  'OWNED',  'NONE',   now())
ON CONFLICT DO NOTHING;

INSERT INTO "Department"(id, department_id, name, updated_at) VALUES
  ('e2e-dept-1', 'dept-1', 'IT', now())
ON CONFLICT DO NOTHING;

INSERT INTO "User"(id, emp_id, name_th, name_en, email, role_system, department_id, updated_at) VALUES
  ('test-admin-id', 'E2E-1', 'เทส แอดมิน', 'Test Admin', 'admin@test.com', 'Super Admin', 'dept-1', now()),
  -- ลูกทีมสำหรับทดสอบผังบุคลากร (ระดับ/หัวหน้า)
  ('e2e-member-1', 'E2E-2', 'เทส สมาชิก', 'Test Member', 'member@test.com', 'member', 'dept-1', now())
ON CONFLICT DO NOTHING;

INSERT INTO "Project"(id, project_code, project_name, status, department, manager_id, updated_at) VALUES
  ('min-proj-1',  'MP-01', 'Minimal Project A',      'In Progress', 'dept-1', 'test-admin-id', now()),
  ('proj-min-99', 'MP-99', 'Super Minimal Project',  'In Progress', 'dept-1', 'test-admin-id', now())
ON CONFLICT DO NOTHING;

INSERT INTO "Task"(id, project_id, task_name, status, assignee_id, updated_at) VALUES
  ('min-task-1',  'min-proj-1',  'Minimal Task 1',             'Pending',     'test-admin-id', now()),
  ('task-min-88', 'proj-min-99', 'Very Minimal Task Display',  'In Progress', 'test-admin-id', now())
ON CONFLICT DO NOTHING;

-- Phase 6: โปรเจกต์ทดสอบ dependency (งาน A → B, A → C) — tests/task-dependencies.spec.ts คืนวันเดิมทุกครั้ง
INSERT INTO "Project"(id, project_code, project_name, status, department, manager_id, start_date, end_date, updated_at) VALUES
  ('e2e-dep-proj', 'E2E-DEP', 'E2E Dependency Project', 'In Progress', 'dept-1', 'test-admin-id', '2027-01-01', '2027-01-31', now())
ON CONFLICT DO NOTHING;

INSERT INTO "Task"(id, project_id, task_name, status, assignee_id, start_date, due_date, updated_at) VALUES
  ('e2e-dep-a', 'e2e-dep-proj', 'E2E Dep A', 'In Progress', 'test-admin-id', '2027-01-01', '2027-01-05', now()),
  ('e2e-dep-b', 'e2e-dep-proj', 'E2E Dep B', 'To Do',       'test-admin-id', '2027-01-06', '2027-01-08', now()),
  ('e2e-dep-c', 'e2e-dep-proj', 'E2E Dep C', 'To Do',       'test-admin-id', '2027-01-06', '2027-01-06', now())
ON CONFLICT DO NOTHING;
