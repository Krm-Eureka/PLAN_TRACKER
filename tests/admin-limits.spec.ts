import { test, expect } from '@playwright/test';

// Admin-editable limits + rate limiting — โหมดทดสอบ login เป็น Super Admin
// ทดสอบที่ "บันทึก" รันเฉพาะใน CI (Postgres ชั่วคราว) และคืนค่าเริ่มต้นทุกครั้ง

test.describe.configure({ mode: 'serial' });

const EXPORT_KEY = 'rate.activity_export';

test.describe('Admin limits', () => {
  test('lists limits for an admin and validates input without writing', async ({ request }) => {
    const res = await request.get('/api/admin/limits');
    expect(res.status()).toBe(200);
    expect(res.headers()['cache-control']).toContain('no-store');
    const { limits } = await res.json();
    const tpl = limits.find((l: { key: string }) => l.key === 'quota.template_tasks');
    expect(tpl).toMatchObject({ kind: 'quota', default: 400, min: 10, max: 1000 });
    expect((await request.put('/api/admin/limits/rate.nope', { data: { value: 5 } })).status()).toBe(404);
    expect((await request.put('/api/admin/limits/quota.template_tasks', { data: { value: 5 } })).status()).toBe(400);
  });

  test('lowering a rate limit blocks with 429, reset restores it', async ({ request }) => {
    test.skip(!process.env.CI, 'writes to the database — CI only');
    const set = await request.put(`/api/admin/limits/${EXPORT_KEY}`, { data: { value: 1, window_sec: 3600, reason: 'E2E' } });
    expect(set.status()).toBe(200);
    try {
      // ตัวนับอาจมีค่าจาก spec อื่นแล้ว → ภายในไม่กี่ครั้งต้องเจอ 429
      let blocked: Awaited<ReturnType<typeof request.get>> | null = null;
      for (let i = 0; i < 3 && !blocked; i++) {
        const r = await request.get('/api/admin/activity/export?format=csv');
        if (r.status() === 429) blocked = r;
        else expect(r.status()).toBe(200);
      }
      expect(blocked).not.toBeNull();
      expect(Number(blocked!.headers()['retry-after'])).toBeGreaterThan(0);
      const body = await blocked!.json();
      expect(body.message).toMatch(/Too many requests/);
    } finally {
      expect((await request.delete(`/api/admin/limits/${EXPORT_KEY}`, { data: { reason: 'E2E cleanup' } })).status()).toBe(200);
    }
    const after = (await (await request.get('/api/admin/limits')).json()).limits.find((l: { key: string }) => l.key === EXPORT_KEY);
    expect(after).toMatchObject({ value: 10, window_sec: 600, overridden: false });
  });

  test('settings shows the Limits tab to an admin', async ({ page }) => {
    await page.goto('/settings');
    await page.getByRole('button', { name: 'Limits' }).click();
    const row = page.getByTestId('limit-quota.template_tasks');
    await expect(row).toBeVisible();
    await expect(row.getByLabel('Tasks per template value')).toHaveValue(/\d+/);
    await expect(row.getByRole('button', { name: 'Save' })).toBeDisabled();
  });
});
