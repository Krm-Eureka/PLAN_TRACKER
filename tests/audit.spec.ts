import { test, expect } from '@playwright/test';

// Audit Trail (เฟส 1) — โหมดทดสอบ login เป็น Super Admin (ดู Audit Trail ได้)
test.describe('Audit Trail API', () => {
  test('activity list returns rows, cursors and rejects bad filters', async ({ request }) => {
    const res = await request.get('/api/admin/activity?limit=5');
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.data)).toBe(true);
    expect(typeof body.headCursor).toBe('string');
    expect(body.filters).toHaveProperty('actions');

    expect((await request.get('/api/admin/activity?entity=bogus')).status()).toBe(400);
    expect((await request.get('/api/admin/activity/tail?since=garbage')).status()).toBe(400);

    const tail = await request.get(`/api/admin/activity/tail?since=${body.headCursor}`);
    expect(tail.status()).toBe(200);
    expect(await tail.json()).toMatchObject({ status: 'success', truncated: false });
  });

  test('export CSV has the audit header', async ({ request }) => {
    const res = await request.get('/api/admin/activity/export?format=csv');
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('text/csv');
    expect(await res.text()).toContain('time_bangkok,time_utc,action');
  });

  test('entity history only for project/task/issue', async ({ request }) => {
    expect((await request.get('/api/audit/user/test-admin-id')).status()).toBe(404);
    expect((await request.get('/api/audit/project/does-not-exist')).status()).toBe(404);
    const ok = await request.get('/api/audit/project/min-proj-1');
    expect(ok.status()).toBe(200);
    expect(Array.isArray((await ok.json()).data)).toBe(true);
  });
});

test.describe('Audit Trail UI', () => {
  // ใน CI ไม่มี session จริง — mock แบบเดียวกับ spec อื่น ไม่งั้น MainLayout จะ signOut อัตโนมัติกลางการทดสอบ
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/auth/session', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: { name: 'Test Admin', email: 'admin@test.com', id: 'test-admin-id' },
          expires: '9999-12-31T23:59:59.999Z',
        }),
      });
    });
  });

  test('settings activity log shows table, live toggle and exports', async ({ page }) => {
    await page.goto('/settings');
    await page.getByRole('button', { name: 'Activity log' }).click();
    await expect(page.getByRole('columnheader', { name: 'Action' })).toBeVisible();
    const live = page.getByRole('button', { name: /Live: off/ });
    await live.click();
    await expect(page.getByRole('button', { name: /Live: on/ })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('link', { name: 'Excel' })).toHaveAttribute('href', /format=xlsx/);

    // ตัวกรองถูกเก็บใน URL
    await page.getByLabel('Source').selectOption('WEB');
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(page).toHaveURL(/source=WEB/);
  });

  test('project page has a History tab', async ({ page }) => {
    await page.goto('/projects/min-proj-1');
    await page.getByRole('button', { name: 'History' }).click();
    await expect(page.getByText(/No change history yet|by .* ·/).first()).toBeVisible();
  });
});
