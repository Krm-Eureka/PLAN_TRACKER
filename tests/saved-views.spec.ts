import { test, expect } from '@playwright/test';

// Saved Views (เฟส 3a) — โหมดทดสอบ login เป็น Super Admin
// ทดสอบที่ "บันทึก" รันเฉพาะใน CI (Postgres ชั่วคราว) — เครื่อง dev ชี้ไป DB จริง จึงข้าม
// ล้าง view/ค่าเริ่มต้นที่สร้างทุกครั้ง เพื่อไม่ให้หน้า Projects ของ test อื่นถูก redirect

test.describe.configure({ mode: 'serial' });

test.describe('Saved Views API', () => {
  test('validates input without writing', async ({ request }) => {
    expect((await request.get('/api/saved-views?page=nope')).status()).toBe(400);
    const list = await request.get('/api/saved-views?page=projects');
    expect(list.status()).toBe(200);
    expect(list.headers()['cache-control']).toContain('no-store');
    const body = await list.json();
    expect(Array.isArray(body.views)).toBe(true);
    expect(body.can_share).toBe(true);
    expect((await request.post('/api/saved-views', { data: { page: 'projects', name: '', query: '' } })).status()).toBe(400);
    expect((await request.patch('/api/saved-views/does-not-exist', { data: { name: 'x' } })).status()).toBe(404);
  });

  test('create, duplicate, default redirect, sv=none, delete', async ({ request, page }) => {
    test.skip(!process.env.CI, 'writes to the database — CI only');
    const name = `E2E overdue ${Date.now()}`;
    const created = await request.post('/api/saved-views', {
      data: { page: 'projects', name, query: 'status=done&sort=updated&junk=1', visibility: 'PRIVATE' },
    });
    expect(created.status()).toBe(201);
    const { view } = await created.json();
    expect(view.query).toBe('sort=updated&status=done');

    try {
      expect((await request.post('/api/saved-views', { data: { page: 'projects', name: name.toUpperCase(), query: '' } })).status()).toBe(409);

      expect((await request.put('/api/saved-views/default', { data: { page: 'projects', view_id: view.id } })).status()).toBe(200);

      await page.route('**/api/auth/session', (route) =>
        route.fulfill({ json: { user: { name: 'Test Admin', email: 'admin@test.com', id: 'test-admin-id' }, expires: '9999-12-31T23:59:59.999Z' } }),
      );
      // เปิดหน้าเปล่า → ไป view เริ่มต้น
      await page.goto('/projects');
      await expect(page).toHaveURL(new RegExp(`status=done.*sv=${view.id}`));
      await expect(page.getByTestId('saved-views').getByRole('button').first()).toContainText(name);

      // ล้างตัวกรอง → ไม่เด้งกลับไป view เริ่มต้น
      await page.goto('/projects?sv=none');
      await expect(page).toHaveURL(/sv=none/);
      await expect(page).not.toHaveURL(/status=done/);
    } finally {
      await request.put('/api/saved-views/default', { data: { page: 'projects', view_id: null } });
      expect((await request.delete(`/api/saved-views/${view.id}`)).status()).toBe(200);
    }
  });

  test('save the current view from the menu', async ({ page, request }) => {
    test.skip(!process.env.CI, 'writes to the database — CI only');
    await page.route('**/api/auth/session', (route) =>
      route.fulfill({ json: { user: { name: 'Test Admin', email: 'admin@test.com', id: 'test-admin-id' }, expires: '9999-12-31T23:59:59.999Z' } }),
    );
    const name = `E2E menu ${Date.now()}`;
    await page.goto('/projects?scope=all&status=hold');
    const menu = page.getByTestId('saved-views');
    await menu.getByRole('button', { name: /Views/ }).click();
    await menu.getByRole('menuitem', { name: 'Save current view…' }).click();
    await menu.getByLabel('View name').fill(name);
    await menu.getByRole('button', { name: 'Save view' }).click();
    await expect(page).toHaveURL(/sv=/);
    await expect(menu.getByRole('button').first()).toContainText(name);

    const { views } = await (await request.get('/api/saved-views?page=projects')).json();
    const saved = views.find((v: { name: string }) => v.name === name);
    expect(saved.query).toBe('scope=all&status=hold');
    await request.delete(`/api/saved-views/${saved.id}`);
  });
});
