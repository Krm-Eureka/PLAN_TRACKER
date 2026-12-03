import { test, expect, type Page } from '@playwright/test';

// Baseline (เฟส 5) — โหมดทดสอบ login เป็น Super Admin; เขียนฐานข้อมูลจึงรันเฉพาะใน CI และลบโปรเจกต์ทุกครั้ง

test.describe.configure({ mode: 'serial' });

const mockSession = (page: Page) =>
  page.route('**/api/auth/session', (route) =>
    route.fulfill({ json: { user: { name: 'Test Admin', email: 'admin@test.com', id: 'test-admin-id' }, expires: '9999-12-31T23:59:59.999Z' } }),
  );

test.describe('Project baseline', () => {
  test.beforeEach(async ({ page }) => mockSession(page));

  test('save, re-baseline with a reason, read the history', async ({ page, request }) => {
    test.skip(!process.env.CI, 'writes to the database — CI only');
    expect((await request.post('/api/projects/does-not-exist/baseline', { data: {} })).status()).toBe(404);

    const code = `99B${100 + Math.floor(Math.random() * 900)}`;
    const res = await request.post('/api/projects', {
      data: { project_code: code, project_name: 'E2E baseline project', start_date: '2026-12-01', end_date: '2027-01-31' },
    });
    expect(res.status()).toBe(200);
    const projectId: string = (await res.json()).data.id;
    try {
      const first = await request.post(`/api/projects/${projectId}/baseline`, { data: {} });
      expect(first.status()).toBe(200);
      expect(await first.json()).toMatchObject({ version: 1 });

      const noReason = await request.post(`/api/projects/${projectId}/baseline`, { data: { reason: '' } });
      expect(noReason.status()).toBe(422);

      const second = await request.post(`/api/projects/${projectId}/baseline`, { data: { reason: 'Customer moved the FAT date' } });
      expect(second.status()).toBe(200);
      expect(await second.json()).toMatchObject({ version: 2 });

      const { baseline } = await (await request.get(`/api/projects/${projectId}/baseline`)).json();
      expect(baseline).toMatchObject({ version: 2, start_date: '2026-12-01', end_date: '2027-01-31' });
      expect(baseline.history.map((v: { version: number }) => v.version)).toEqual([2, 1]);
      expect(baseline.history[0].reason).toBe('Customer moved the FAT date');

      // UI: ป้ายที่หัวโปรเจกต์ → หน้าต่างประวัติ; re-baseline ต้องใส่เหตุผลก่อน
      await page.goto(`/projects/${projectId}`);
      const chip = page.getByTestId('baseline-chip');
      await expect(chip).toContainText('Baseline v2');
      await chip.click();
      const dialog = page.getByRole('dialog', { name: 'Project baseline' });
      await expect(dialog.getByTestId('baseline-history').locator('tbody tr')).toHaveCount(2);
      const save = dialog.getByRole('button', { name: 'Re-baseline (v3)' });
      await expect(save).toBeDisabled();
      await expect(dialog.getByTestId('required-hint')).toBeVisible();
      await dialog.getByLabel('Reason for re-baselining').fill('Scope added');
      await expect(save).toBeEnabled();
    } finally {
      await request.delete(`/api/projects/${projectId}`);
    }
  });
});
