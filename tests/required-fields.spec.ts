import { test, expect } from '@playwright/test';

// ช่องบังคับ: มี * สีแดง และปุ่มบันทึกถูกปิดจนกว่าจะกรอกครบ (ไม่เขียนข้อมูล)
test.beforeEach(async ({ page }) => {
  await page.route('**/api/auth/session', (route) =>
    route.fulfill({ json: { user: { name: 'Test Admin', email: 'admin@test.com', id: 'test-admin-id' }, expires: '9999-12-31T23:59:59.999Z' } }),
  );
});

test('Add Project: create stays disabled until code and name are filled', async ({ page }) => {
  await page.goto('/projects');
  await page.getByRole('button', { name: 'Add Project' }).filter({ visible: true }).first().click();
  const create = page.getByRole('button', { name: 'Create Project' });
  await expect(create).toBeDisabled();
  await expect(page.getByTestId('required-hint')).toBeVisible();
  await expect(page.locator('label', { hasText: 'Project name' }).locator('span.text-red-500')).toHaveText('*');

  // กรอกแค่ชื่อ — ยังขาดรหัส → ยังกดไม่ได้
  await page.locator('input[name="project_name"]').fill('E2E required check');
  await expect(create).toBeDisabled();
});
