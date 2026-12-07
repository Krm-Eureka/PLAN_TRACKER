import { test, expect } from '@playwright/test';

// ผังองค์กร (เฟส 2a) — โหมดทดสอบ login เป็น Super Admin (แก้ผังได้)
// การทดสอบที่ "บันทึก" ผังรันเฉพาะใน CI (Postgres ชั่วคราว) — เครื่อง dev ชี้ไป DB จริง จึงข้าม

test.describe('Org Chart API', () => {
  test('GET returns the tree and edit rights', async ({ request }) => {
    const res = await request.get('/api/org');
    expect(res.status()).toBe(200);
    expect(res.headers()['cache-control']).toContain('no-store');
    const body = await res.json();
    expect(Array.isArray(body.nodes)).toBe(true);
    expect(Array.isArray(body.people)).toBe(true);
    expect(body.can_edit).toBe(true);
  });

  test('POST rejects bad payloads and rule breaks without writing', async ({ request }) => {
    expect((await request.post('/api/org/changes', { data: { reason: '', ops: [] } })).status()).toBe(400);
    expect((await request.post('/api/org/changes', { data: { reason: 'e2e check', ops: [{ op: 'drop_table' }] } })).status()).toBe(400);

    // หน่วยเป็นแม่ของตัวเองไม่ได้ → 422
    const { nodes } = await (await request.get('/api/org')).json();
    test.skip(!nodes.length, 'no units in this database');
    const id = nodes[0].department_id;
    const res = await request.post('/api/org/changes', { data: { reason: 'e2e check', ops: [{ op: 'move_node', department_id: id, parent: id }] } });
    expect(res.status()).toBe(422);
    expect((await res.json()).issues.length).toBeGreaterThan(0);
  });
});

test.describe('Org Chart UI', () => {
  test.beforeEach(async ({ page }) => {
    // MainLayout จะ signOut ถ้าไม่มี session ฝั่ง client — จำลอง session ของผู้ทดสอบ
    await page.route('**/api/auth/session', (route) =>
      route.fulfill({
        json: { user: { name: 'Test Admin', email: 'admin@test.com', id: 'test-admin-id' }, expires: '9999-12-31T23:59:59.999Z' },
      }),
    );
  });

  test('shows the tree read-only until Edit is pressed', async ({ page }) => {
    await page.goto('/org');
    await expect(page.getByRole('heading', { name: 'Org Chart' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Organization chart' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add unit' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Add unit' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Review & save \(0\)/ })).toBeDisabled();

    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
  });

  test('add a unit, review with a reason and save', async ({ page }) => {
    test.skip(!process.env.CI, 'writes to the database — CI only');
    const name = `E2E Team ${Date.now()}`;
    await page.goto('/org');
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('button', { name: 'Add unit' }).click();

    const editor = page.getByRole('dialog', { name: 'Add a unit' });
    await editor.getByLabel('Name').fill(name);
    await editor.getByLabel('Type').selectOption('TEAM');
    await editor.getByRole('button', { name: 'Add', exact: true }).click();

    await expect(page.getByTestId(`org-node-${name}`)).toBeVisible();
    await page.getByRole('button', { name: /Review & save \(1\)/ }).click();

    const review = page.getByRole('dialog', { name: /Review 1 change/ });
    await expect(review.getByText(name)).toBeVisible();
    // เหตุผลไม่บังคับ — กดบันทึกได้ทันที (ใส่ไว้เพื่อให้ตรวจใน log ได้)
    await expect(review.getByRole('button', { name: 'Save changes' })).toBeEnabled();
    await review.getByLabel(/Reason/).fill('e2e: add a team');
    await review.getByRole('button', { name: 'Save changes' }).click();

    await expect(review).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
    await expect(page.getByTestId(`org-node-${name}`)).toBeVisible();
  });

  test('chart view shows boxes, minimap and exports a PNG', async ({ page }) => {
    await page.goto('/org');
    await page.getByRole('button', { name: 'Chart' }).click();
    await expect(page).toHaveURL(/view=chart/);
    await expect(page.getByTestId('org-canvas')).toBeVisible();
    await expect(page.getByTestId('org-box-IT')).toBeVisible();
    await expect(page.getByRole('img', { name: 'Org chart overview' })).toBeVisible();

    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'PNG' }).click();
    expect((await download).suggestedFilename()).toMatch(/^org-chart-\d{4}-\d{2}-\d{2}\.png$/);

    // กลับมุมมอง Tree ได้
    await page.getByRole('button', { name: 'Tree' }).click();
    await expect(page.getByRole('list', { name: 'Organization chart' })).toBeVisible();
  });

  test('dragging a box in the chart saves its position', async ({ page }) => {
    test.skip(!process.env.CI, 'writes to the database — CI only');
    await page.goto('/org?view=chart');
    await page.getByRole('button', { name: 'Edit', exact: true }).click();

    const box = page.getByTestId('org-box-IT');
    const b = (await box.boundingBox())!;
    await page.mouse.move(b.x + 40, b.y + 20);
    await page.mouse.down();
    await page.mouse.move(b.x + 140, b.y + 120, { steps: 8 });
    await page.mouse.up();

    await page.getByRole('button', { name: /Review & save \(1\)/ }).click();
    const review = page.getByRole('dialog', { name: /Review 1 change/ });
    await expect(review.getByText('1 unit moved')).toBeVisible();
    await review.getByLabel(/Reason/).fill('e2e: move a box');
    await review.getByRole('button', { name: 'Save changes' }).click();
    await expect(review).toHaveCount(0);

    const { nodes } = await (await page.request.get('/api/org')).json();
    const it = nodes.find((n: { name: string }) => n.name === 'IT');
    expect(typeof it.layout_x).toBe('number');
    expect(typeof it.layout_y).toBe('number');
  });

  test('people view: capsules, list layout and the detail drawer', async ({ page }) => {
    await page.goto('/org?view=people&dept=dept-1');
    await expect(page.getByTestId('org-people-canvas')).toBeVisible();
    await expect(page.getByTestId('org-personcard-test-admin-id')).toBeVisible();
    await page.getByTestId('org-personcard-test-admin-id').click();
    const drawer = page.getByTestId('org-person-drawer');
    await expect(drawer.getByText('admin@test.com')).toBeVisible();
    await expect(drawer.getByTestId('org-person-edit')).toHaveCount(0);
    await drawer.getByRole('button', { name: 'Close' }).click();

    await page.getByRole('button', { name: 'List', exact: true }).click();
    await expect(page.getByTestId('org-personrow-test-admin-id')).toBeVisible();
  });

  test('people view: set a rank and a supervisor, review and save', async ({ page }) => {
    test.skip(!process.env.CI, 'writes to the database — CI only');
    await page.goto('/org?view=people&dept=dept-1');
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(page.getByTestId('org-unassigned')).toBeVisible();

    await page.getByTestId('org-personcard-test-admin-id').click();
    const drawer = page.getByTestId('org-person-drawer');
    await drawer.getByLabel('Rank').selectOption('MANAGER');
    await drawer.getByRole('button', { name: 'Close' }).click();

    await page.getByTestId('org-personcard-e2e-member-1').click();
    await drawer.getByLabel('Supervisor').selectOption('test-admin-id');
    await drawer.getByRole('button', { name: 'Close' }).click();

    await page.getByRole('button', { name: /Review & save \(2\)/ }).click();
    const review = page.getByRole('dialog', { name: /Review 2 changes/ });
    await expect(review.getByTestId('org-change-counts')).toBeVisible();
    await review.getByRole('button', { name: 'Save changes' }).click();
    await expect(review).toHaveCount(0);

    const { people } = await (await page.request.get('/api/org')).json();
    const byId = new Map(people.map((p: { id: string }) => [p.id, p]));
    expect(byId.get('test-admin-id')).toMatchObject({ org_rank: 'MANAGER' });
    expect(byId.get('e2e-member-1')).toMatchObject({ supervisor_id: 'test-admin-id' });

    // คืนค่าเดิม
    const restore = await page.request.post('/api/org/changes', {
      data: {
        reason: 'e2e: restore',
        ops: [
          { op: 'set_supervisor', user_id: 'e2e-member-1', supervisor_id: null },
          { op: 'set_rank', user_id: 'test-admin-id', org_rank: 'MEMBER' },
        ],
      },
    });
    expect(restore.status()).toBe(200);
  });

  test('chart boxes link to the people view', async ({ page }) => {
    await page.goto('/org?view=chart');
    // มีกล่องเดียวบนผัง → fitView ซูมจน MiniMap ทับปุ่ม; กดด้วยคีย์บอร์ดแทนการคลิก
    const link = page.getByRole('button', { name: 'View people in IT' });
    await link.focus();
    await link.press('Enter');
    await expect(page).toHaveURL(/view=people/);
    await expect(page.getByTestId('org-people-canvas')).toBeVisible();
  });
});
