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

// flow จริงกับฐานข้อมูล CI (seed: e2e-dep-proj, งาน A → B, A → C) — คืนวัน/ลบลิงก์ทุกครั้ง
test.describe('Task dependencies flow', () => {
  test.describe.configure({ mode: 'serial' });

  const PROJECT = 'e2e-dep-proj';
  const ORIGINAL = {
    'e2e-dep-a': { start_date: '2027-01-01', due_date: '2027-01-05' },
    'e2e-dep-b': { start_date: '2027-01-06', due_date: '2027-01-08' },
    'e2e-dep-c': { start_date: '2027-01-06', due_date: '2027-01-06' },
  } as const;

  test('linked tasks move only when the user picks them', async ({ page, request }) => {
    test.skip(!process.env.CI, 'writes to the database — CI only');
    const created: string[] = [];
    const datesOf = async () => {
      const res = await request.get(`/api/tasks?project_id=${PROJECT}`);
      expect(res.status()).toBe(200);
      const rows: { id: string; start_date: string; due_date: string }[] = (await res.json()).data;
      return Object.fromEntries(rows.map((t) => [t.id, { start_date: t.start_date, due_date: t.due_date }]));
    };
    try {
      for (const successor of ['e2e-dep-b', 'e2e-dep-c']) {
        const res = await request.post('/api/tasks/dependencies', { data: { predecessor_id: 'e2e-dep-a', successor_id: successor } });
        expect(res.status()).toBe(201);
        created.push((await res.json()).dependency.id);
      }
      // วนกลับ = 422
      expect((await request.post('/api/tasks/dependencies', { data: { predecessor_id: 'e2e-dep-b', successor_id: 'e2e-dep-a' } })).status()).toBe(422);

      // เลื่อน A ไป 2 วัน (ผ่าน route เดิม) → B, C เริ่มเร็วเกินไป
      expect((await request.put('/api/tasks/dates', { data: { task_id: 'e2e-dep-a', start_date: '2027-01-03', due_date: '2027-01-07' } })).status()).toBe(200);
      const all = await (await request.post('/api/tasks/dependencies/preview', { data: { task_id: 'e2e-dep-a', start_date: '2027-01-03', due_date: '2027-01-07' } })).json();
      expect(all.moves.map((m: { task_id: string }) => m.task_id).sort()).toEqual(['e2e-dep-b', 'e2e-dep-c']);

      // ไม่เลือกงานไหน = ไม่มีอะไรขยับ
      expect((await request.post('/api/tasks/dependencies/cascade', { data: { task_id: 'e2e-dep-a', only: [], signature: all.signature } })).status()).toBe(400);
      let dates = await datesOf();
      expect(dates['e2e-dep-b']).toEqual(ORIGINAL['e2e-dep-b']);
      expect(dates['e2e-dep-c']).toEqual(ORIGINAL['e2e-dep-c']);

      // เลือก C อย่างเดียว → C ขยับ, B อยู่ที่เดิม
      const onlyC = await (
        await request.post('/api/tasks/dependencies/preview', { data: { task_id: 'e2e-dep-a', start_date: '2027-01-03', due_date: '2027-01-07', only: ['e2e-dep-c'] } })
      ).json();
      const applied = await request.post('/api/tasks/dependencies/cascade', { data: { task_id: 'e2e-dep-a', only: ['e2e-dep-c'], signature: onlyC.signature } });
      expect(applied.status()).toBe(200);
      expect(await applied.json()).toMatchObject({ moved: 1 });
      dates = await datesOf();
      expect(dates['e2e-dep-c']).toEqual({ start_date: '2027-01-08', due_date: '2027-01-08' });
      expect(dates['e2e-dep-b']).toEqual(ORIGINAL['e2e-dep-b']);

      // signature เก่า = 409
      expect((await request.post('/api/tasks/dependencies/cascade', { data: { task_id: 'e2e-dep-a', only: ['e2e-dep-c'], signature: onlyC.signature } })).status()).toBe(409);

      // B ยังขัดกับ A → conflict + ป้ายหน้า Tasks
      const { conflicts } = await (await request.get(`/api/projects/${PROJECT}/dependencies`)).json();
      expect(conflicts.map((c: { successor_id: string }) => c.successor_id)).toEqual(['e2e-dep-b']);
      await page.route('**/api/auth/session', (route) =>
        route.fulfill({ json: { user: { name: 'Test Admin', email: 'admin@test.com', id: 'test-admin-id' }, expires: '9999-12-31T23:59:59.999Z' } }),
      );
      await page.goto('/tasks');
      await page.getByPlaceholder(/Search task, project/).fill('E2E Dep B');
      await expect(page.getByTestId('dependency-badges').filter({ hasText: 'Date conflict' }).filter({ visible: true }).first()).toBeVisible({ timeout: 10000 });
    } finally {
      for (const id of created) await request.delete(`/api/tasks/dependencies/${id}`);
      for (const [task_id, d] of Object.entries(ORIGINAL)) await request.put('/api/tasks/dates', { data: { task_id, ...d } });
    }
  });
});
