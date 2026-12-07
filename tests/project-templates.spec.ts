import { test, expect, type Page } from '@playwright/test';

// Project Templates (เฟส 4a) — โหมดทดสอบ login เป็น Super Admin (จัดการเทมเพลตได้)
// ทดสอบที่ "บันทึก" รันเฉพาะใน CI (Postgres ชั่วคราว) และลบเทมเพลตที่สร้างทุกครั้ง

test.describe.configure({ mode: 'serial' });

const mockSession = (page: Page) =>
  page.route('**/api/auth/session', (route) =>
    route.fulfill({ json: { user: { name: 'Test Admin', email: 'admin@test.com', id: 'test-admin-id' }, expires: '9999-12-31T23:59:59.999Z' } }),
  );

test.describe('Project Templates API', () => {
  test('lists templates and rejects bad input without writing', async ({ request }) => {
    const res = await request.get('/api/project-templates?include_inactive=1');
    expect(res.status()).toBe(200);
    const list = await res.json();
    expect(list.can_manage).toBe(true);
    expect(list.task_limit).toBe(400); // ค่าเริ่มต้น (แอดมินเปลี่ยนได้ใน Settings › Limits)
    expect((await request.post('/api/project-templates', { data: { name: '', tasks: [] } })).status()).toBe(400);
    const over = await request.post('/api/project-templates', {
      data: { name: 'too big', tasks: Array.from({ length: 401 }, (_, i) => ({ key: `k${i}`, task_name: 'x', start_offset_days: 0, duration_days: 1 })) },
    });
    // เกินเพดานที่ตั้งไว้ → 422 จาก service (Zod รับได้ถึงเพดานระบบ 1000)
    expect(over.status()).toBe(422);
    expect((await over.json()).message).toContain('up to 400 tasks');
    expect((await request.get('/api/project-templates/does-not-exist')).status()).toBe(404);
  });

  test('create, read back, update, delete', async ({ request }) => {
    test.skip(!process.env.CI, 'writes to the database — CI only');
    const name = `E2E template ${Date.now()}`;
    const created = await request.post('/api/project-templates', {
      data: {
        name,
        project_type: 'm',
        tasks: [
          { key: 'a', task_name: 'Design', start_offset_days: 0, duration_days: 5, phase_tags: ['sd'] },
          { key: 'a1', parent_key: 'a', task_name: 'Concept', start_offset_days: 0, duration_days: 2 },
          { key: 'b', task_name: 'Build', start_offset_days: 5, duration_days: 10, task_type: 'install' },
        ],
      },
    });
    expect(created.status()).toBe(201);
    const { template } = await created.json();
    try {
      expect((await request.post('/api/project-templates', { data: { name: name.toUpperCase(), tasks: [] } })).status()).toBe(409);
      const detail = (await (await request.get(`/api/project-templates/${template.id}`)).json()).template;
      expect(detail).toMatchObject({ project_type: 'M', task_count: 3 });
      expect(detail.tasks[1].parent_key).toBe(detail.tasks[0].key);
      expect(detail.tasks[0].phase_tags).toEqual(['SD']);

      const tasks = detail.tasks.slice(0, 2).map(({ id: _id, ...t }: { id: string }) => t);
      const put = await request.put(`/api/project-templates/${template.id}`, { data: { name, is_active: false, tasks } });
      expect(put.status()).toBe(200);
      expect((await put.json()).template).toMatchObject({ is_active: false, task_count: 2 });
    } finally {
      expect((await request.delete(`/api/project-templates/${template.id}`)).status()).toBe(200);
    }
  });
});

test.describe('Project Templates UI', () => {
  test.beforeEach(async ({ page }) => mockSession(page));

  test('Settings shows templates; the editor counts tasks against the limit', async ({ page }) => {
    await page.goto('/settings');
    const manager = page.getByTestId('template-manager');
    await expect(manager).toBeVisible();
    await manager.getByRole('button', { name: 'New template' }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit template' });
    await expect(dialog.getByTestId('template-task-count')).toHaveText('0 / 400 tasks');
    await dialog.getByRole('button', { name: 'Add task' }).click();
    await dialog.getByRole('button', { name: 'Add task' }).click();
    await expect(dialog.getByTestId('template-task-count')).toHaveText('2 / 400 tasks');
    await dialog.getByLabel('Task 2 name').fill('Second');
    await dialog.getByRole('button', { name: 'Make task 2 a subtask' }).click();
    await expect(dialog.getByRole('button', { name: 'Make task 2 a main task' })).toBeVisible();
    // ช่องบังคับยังว่าง (ชื่อเทมเพลต + ชื่องานที่ 1) → ปุ่มบันทึกถูกปิดและมีข้อความบอก
    await expect(dialog.getByRole('button', { name: 'Save template' })).toBeDisabled();
    await expect(dialog.getByTestId('required-hint')).toBeVisible();
    await dialog.getByLabel(/^Name\b/).fill('Draft');
    await dialog.getByLabel('Task 1 name').fill('First');
    await expect(dialog.getByRole('button', { name: 'Save template' })).toBeEnabled();
    await expect(dialog.getByTestId('required-hint')).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });

  test('save a project as a template', async ({ page, request }) => {
    test.skip(!process.env.CI, 'writes to the database — CI only');
    await page.goto('/projects/min-proj-1');
    await page.getByRole('button', { name: 'More' }).click();
    await page.getByRole('button', { name: 'Save as template' }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit template' });
    await expect(dialog.getByTestId('template-task-count')).toHaveText(/^[1-9]\d* \/ 400 tasks$/);
    const name = `E2E from project ${Date.now()}`;
    await dialog.getByLabel(/^Name\b/).fill(name);
    await dialog.getByRole('button', { name: 'Save template' }).click();
    await expect(dialog).toBeHidden();

    const { templates } = await (await request.get('/api/project-templates?include_inactive=1')).json();
    const saved = templates.find((t: { name: string }) => t.name === name);
    expect(saved.task_count).toBeGreaterThan(0);
    await request.delete(`/api/project-templates/${saved.id}`);
  });
});

// เฟส 4b — ใช้เทมเพลต: สร้างโปรเจกต์พร้อมงาน / เพิ่มงานให้โปรเจกต์เดิม (ลบโปรเจกต์และเทมเพลตทุกครั้ง)
test.describe('Use a template', () => {
  test.beforeEach(async ({ page }) => mockSession(page));

  test('create a project with a template, then add the template again from the project page', async ({ page, request }) => {
    test.skip(!process.env.CI, 'writes to the database — CI only');
    const name = `E2E apply ${Date.now()}`;
    const tpl = await request.post('/api/project-templates', {
      data: {
        name,
        project_type: 'Z',
        tasks: [
          { key: 'a', task_name: 'Design', start_offset_days: 0, duration_days: 5 },
          { key: 'a1', parent_key: 'a', task_name: 'Concept', start_offset_days: 1, duration_days: 2 },
          { key: 'b', task_name: 'Build', start_offset_days: 30, duration_days: 3 },
        ],
      },
    });
    expect(tpl.status()).toBe(201);
    const { template } = await tpl.json();
    let projectId = '';
    try {
      const code = `99Z${100 + Math.floor(Math.random() * 900)}`;
      expect(
        (await request.post('/api/projects', { data: { project_code: code, project_name: 'E2E no start', template_id: template.id } })).status(),
      ).toBe(400);
      const res = await request.post('/api/projects', {
        data: { project_code: code, project_name: 'E2E template project', start_date: '2026-12-01', template_id: template.id },
      });
      expect(res.status()).toBe(200);
      projectId = (await res.json()).data.id;

      // หมายเหตุ: โหมด E2E mock prisma.task.findMany (src/lib/prisma.ts) — อ่านงานกลับผ่าน API ไม่ได้
      // ตรวจจากผลของ API/หน้าจอแทน (วันที่/ลำดับตรวจละเอียดใน src/lib/__tests__/applyTemplate.test.ts)
      const viaApi = await request.post(`/api/projects/${projectId}/apply-template`, { data: { template_id: template.id, anchor_date: '2027-01-10' } });
      expect(viaApi.status()).toBe(200);
      expect(await viaApi.json()).toMatchObject({ created: 3, anchor: '2027-01-10' });
      expect((await request.post(`/api/projects/${projectId}/apply-template`, { data: { template_id: 'nope' } })).status()).toBe(404);

      // UI: เลือกเทมเพลต → เห็นตัวอย่างวันที่ → เพิ่ม
      await page.goto(`/projects/${projectId}`);
      await page.getByRole('button', { name: 'More' }).click();
      await page.getByRole('button', { name: 'Add tasks from template' }).click();
      const dialog = page.getByRole('dialog', { name: 'Add tasks from template' });
      await dialog.getByRole('combobox').selectOption(template.id);
      const preview = dialog.getByTestId('template-preview');
      await expect(preview.locator('tbody tr')).toHaveCount(3);
      await expect(preview.locator('tbody tr').nth(2)).toContainText('31/12/2026');
      await dialog.getByRole('button', { name: 'Add 3 tasks' }).click();
      await expect(dialog).toBeHidden();
      await expect(page.getByText(/Added 3 tasks/)).toBeVisible();
    } finally {
      if (projectId) await request.delete(`/api/projects/${projectId}`);
      await request.delete(`/api/project-templates/${template.id}`);
    }
  });
});
