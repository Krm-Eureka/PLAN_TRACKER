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
    expect((await res.json()).can_manage).toBe(true);
    expect((await request.post('/api/project-templates', { data: { name: '', tasks: [] } })).status()).toBe(400);
    const over = await request.post('/api/project-templates', {
      data: { name: 'too big', tasks: Array.from({ length: 401 }, (_, i) => ({ key: `k${i}`, task_name: 'x', start_offset_days: 0, duration_days: 1 })) },
    });
    expect(over.status()).toBe(400);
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
    // บันทึกโดยไม่มีชื่อ → บอกเหตุผล ไม่ส่งไป server
    await dialog.getByRole('button', { name: 'Save template' }).click();
    await expect(dialog.getByRole('alert')).toHaveText('Enter a template name');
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
    await dialog.getByLabel('Name', { exact: true }).fill(name);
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

      const listTasks = async () =>
        ((await (await request.get(`/api/tasks?project_id=${projectId}`)).json()).data as { task_name: string; start_date: string; due_date: string; task_order: string; status: string }[]).sort(
          (x, y) => x.task_order.localeCompare(y.task_order, undefined, { numeric: true }),
        );
      const first = await listTasks();
      expect(first.map((t) => [t.task_order, t.task_name, t.start_date, t.due_date])).toEqual([
        ['1', 'Design', '2026-12-01', '2026-12-05'],
        ['1.1', 'Concept', '2026-12-02', '2026-12-03'],
        ['2', 'Build', '2026-12-31', '2027-01-02'],
      ]);
      expect(first.every((t) => t.status === 'To Do')).toBe(true);

      // UI: เพิ่มชุดเดิมอีกรอบ เริ่มวันที่เลือก → ต่อท้าย งานเดิมอยู่ครบ
      await page.goto(`/projects/${projectId}`);
      await page.getByRole('button', { name: 'More' }).click();
      await page.getByRole('button', { name: 'Add tasks from template' }).click();
      const dialog = page.getByRole('dialog', { name: 'Add tasks from template' });
      await dialog.getByRole('combobox').selectOption(template.id);
      await expect(dialog.getByTestId('template-preview').locator('tbody tr')).toHaveCount(3);
      await dialog.getByRole('button', { name: 'Add 3 tasks' }).click();
      await expect(dialog).toBeHidden();

      const second = await listTasks();
      expect(second).toHaveLength(6);
      expect(second.slice(3).map((t) => [t.task_order, t.task_name])).toEqual([
        ['3', 'Design'],
        ['3.1', 'Concept'],
        ['4', 'Build'],
      ]);
    } finally {
      if (projectId) await request.delete(`/api/projects/${projectId}`);
      await request.delete(`/api/project-templates/${template.id}`);
    }
  });
});
