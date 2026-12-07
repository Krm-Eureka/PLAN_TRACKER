import { test, expect } from '@playwright/test';

// Task dependencies (เฟส 6) — โหมด E2E mock การอ่าน Task (findUnique/findMany) จึงทดสอบสัญญา API ที่ไม่ต้องอ่านงานจริง
// กติกาวน/ข้ามโปรเจกต์/cascade ละเอียดอยู่ใน Vitest (taskDependencies, taskDependencyService) และ scripts/db/test_task_dependency.sql

test.describe('Task dependencies API', () => {
  test('rejects bad input before touching data', async ({ request }) => {
    const id = '0190a000-0000-7000-8000-000000000001';
    const bad = async (res: Awaited<ReturnType<typeof request.post>>) => expect([400, 422]).toContain(res.status());

    await bad(await request.post('/api/tasks/dependencies', { data: { predecessor_id: id, successor_id: id, type: 'FF' } }));
    await bad(await request.post('/api/tasks/dependencies', { data: { predecessor_id: id, successor_id: id, lag_days: 400 } }));
    await bad(await request.post('/api/tasks/dependencies', { data: { predecessor_id: id, successor_id: id, lag_days: -31 } }));
    await bad(await request.patch(`/api/tasks/dependencies/${id}`, { data: {} }));
    await bad(await request.post('/api/tasks/dependencies/preview', { data: { task_id: id, start_date: '', due_date: '2026-12-10' } }));
    await bad(await request.post('/api/tasks/dependencies/preview', { data: { task_id: id, start_date: '2026-12-31', due_date: 'not-a-date' } }));
    await bad(await request.post('/api/tasks/dependencies/cascade', { data: { task_id: id } }));
  });

  test('unknown project and link return 404', async ({ request }) => {
    expect((await request.get('/api/projects/does-not-exist/dependencies')).status()).toBe(404);
    expect((await request.delete('/api/tasks/dependencies/0190a000-0000-7000-8000-00000000dead')).status()).toBe(404);
    expect(
      (await request.patch('/api/tasks/dependencies/0190a000-0000-7000-8000-00000000dead', { data: { lag_days: 2 } })).status(),
    ).toBe(404);
  });
});
