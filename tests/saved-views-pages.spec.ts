import { test, expect, type Page } from '@playwright/test';

// Saved Views (เฟส 3b): ตัวกรองของ Tasks / Issue Log / Timeline / Calendar อยู่ใน URL และมีเมนู Views
// ตรวจว่า URL เปลี่ยนตามตัวกรอง, รีเฟรชแล้วยังอยู่, และไม่โหลดหน้าใหม่ทั้งหน้า

const mockSession = (page: Page) =>
  page.route('**/api/auth/session', (route) =>
    route.fulfill({ json: { user: { name: 'Test Admin', email: 'admin@test.com', id: 'test-admin-id' }, expires: '9999-12-31T23:59:59.999Z' } }),
  );

test.describe('Filters in the URL', () => {
  test.beforeEach(async ({ page }) => mockSession(page));

  test('Tasks: search and status go into the URL and survive a reload', async ({ page }) => {
    await page.goto('/tasks');
    await expect(page.getByTestId('saved-views')).toBeVisible();
    await page.getByPlaceholder('Search task, project code/name, assignee or tag…').fill('Minimal');
    await expect(page).toHaveURL(/q=Minimal/);
    await page.reload();
    await expect(page.getByPlaceholder('Search task, project code/name, assignee or tag…')).toHaveValue('Minimal');
  });

  test('Issue Log: status chip goes into the URL', async ({ page }) => {
    await page.goto('/issues');
    await page.getByRole('button', { name: 'Resolved', exact: true }).click();
    await expect(page).toHaveURL(/status=Resolved/);
    await page.getByRole('button', { name: 'All', exact: true }).click();
    await expect(page).not.toHaveURL(/status=/);
    await expect(page.getByTestId('saved-views')).toBeVisible();
  });

  test('Timeline: range and status go into the URL', async ({ page }) => {
    await page.goto('/timeline');
    await page.getByRole('button', { name: 'This year' }).click();
    await page.getByRole('button', { name: 'Done / cancelled' }).click();
    await expect(page).toHaveURL(/range=year/);
    await expect(page).toHaveURL(/status=done/);
    await page.reload();
    await expect(page).toHaveURL(/range=year/);
  });

  test('Calendar: search goes into the URL', async ({ page }) => {
    await page.goto('/weekly');
    await page.getByPlaceholder('Search task / project code / customer / assignee').fill('Minimal');
    await expect(page).toHaveURL(/q=Minimal/);
    await expect(page.getByTestId('saved-views')).toBeVisible();
  });
});

test.describe('Saved view on Timeline', () => {
  test.beforeEach(async ({ page }) => mockSession(page));

  test('default view opens when the page has no filters', async ({ page, request }) => {
    test.skip(!process.env.CI, 'writes to the database — CI only');
    const name = `E2E timeline ${Date.now()}`;
    const res = await request.post('/api/saved-views', { data: { page: 'timeline', name, query: 'range=all&status=all', make_default: true } });
    expect(res.status()).toBe(201);
    const { view } = await res.json();
    try {
      await page.goto('/timeline');
      await expect(page).toHaveURL(new RegExp(`range=all.*sv=${view.id}|sv=${view.id}.*range=all`));
      await expect(page.getByTestId('saved-views').getByRole('button').first()).toContainText(name);
      await page.goto('/timeline?sv=none');
      await expect(page).not.toHaveURL(/range=all/);
    } finally {
      await request.put('/api/saved-views/default', { data: { page: 'timeline', view_id: null } });
      await request.delete(`/api/saved-views/${view.id}`);
    }
  });
});
