import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * ผังองค์กร (เฟส 2a): service + route ด้วย DB จำลอง
 * ตรวจ: สิทธิ์ 401/403, Zod 400, stale 409, ผิดกติกา 422, transaction + advisory lock, ลำดับการตั้งแม่, Audit พร้อมเหตุผล
 */
const T0 = new Date("2026-12-01T00:00:00.000Z");
const h = vi.hoisted(() => {
  const db = {
    department: { findMany: vi.fn(), create: vi.fn(async (a: unknown) => a), update: vi.fn(async (a: unknown) => a) },
    user: { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn(async (a: unknown) => a) },
    taskAssignee: { findMany: vi.fn(async () => [] as unknown[]) },
    projectDepartment: { findMany: vi.fn() },
    $executeRaw: vi.fn(async () => 1),
    $transaction: vi.fn(),
  };
  return {
    db,
    ctx: { current: null as null | Record<string, unknown> },
    canManage: vi.fn(async () => true),
    invalidate: vi.fn(),
    audit: vi.fn(async () => {}),
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: h.db }));
vi.mock("@/app/api/auth/[...nextauth]/route", () => ({ authOptions: {} }));
vi.mock("@/lib/logger", () => ({ audit: h.audit, logActivity: vi.fn(async () => {}) }));
vi.mock("@/lib/permissions", async (orig) => {
  const real = await orig<typeof import("@/lib/permissions")>();
  return {
    ...real,
    getSessionContext: vi.fn(async () => h.ctx.current),
    canManageOrg: h.canManage,
    invalidateProjectAccessCache: h.invalidate,
  };
});

import { NextRequest } from "next/server";
import { GET as getOrg } from "@/app/api/org/route";
import { POST as postChanges } from "@/app/api/org/changes/route";
import { GET as getPersonCard } from "@/app/api/org/people/[id]/route";
import { applyOrgChanges, getOrgPersonCard, getOrgView, orgAuditDetails } from "@/lib/orgService";

const admin = { id: "u-admin", token: "", email: "a@co.th", department: "IT", role_system: "Admin", isAdmin: true };
const dept = (department_id: string, over: Record<string, unknown> = {}) => ({
  id: `row-${department_id}`,
  department_id,
  name: department_id,
  parent_department_id: null,
  node_type: "DEPARTMENT",
  head_user_id: null,
  sort_order: 0,
  color: null,
  is_active: true,
  layout_x: null,
  layout_y: null,
  updated_at: T0,
  ...over,
});
const user = (id: string, department_id: string | null, role_system = "member", over: Record<string, unknown> = {}) => ({
  id,
  name_en: `Name ${id}`,
  name_th: "",
  nickname: null,
  position: null,
  department_id,
  role_system,
  color: null,
  org_rank: "MEMBER",
  supervisor_id: null,
  updated_at: T0,
  ...over,
});

function seed() {
  h.db.department.findMany.mockResolvedValue([
    dept("DIV", { node_type: "DIVISION", name: "Design Division" }),
    dept("IT", { parent_department_id: "DIV" }),
    dept("MD"),
  ]);
  h.db.user.findMany.mockResolvedValue([user("u1", "IT"), user("u2", "MD"), user("u-new", null, "pending")]);
  h.db.projectDepartment.findMany.mockResolvedValue([
    { department_id: "IT", project: { status: "In Progress" } },
    { department_id: "IT", project: { status: "Done" } },
  ]);
}

const post = (body: unknown) =>
  postChanges(new NextRequest("http://localhost/api/org/changes", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  h.ctx.current = admin;
  h.canManage.mockResolvedValue(true);
  h.db.$transaction.mockImplementation(async (fn: (tx: typeof h.db) => unknown) => fn(h.db));
  seed();
});

describe("GET /api/org", () => {
  it("401 without a session, 403 for pending accounts", async () => {
    h.ctx.current = null;
    expect((await getOrg()).status).toBe(401);
    h.ctx.current = { ...admin, id: "u-new", role_system: "pending", isAdmin: false };
    expect((await getOrg()).status).toBe(403);
  });

  it("returns the whole tree with stats, division names and no-store", async () => {
    const res = await getOrg();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = await res.json();
    const it_ = body.nodes.find((n: { department_id: string }) => n.department_id === "IT");
    expect(it_).toMatchObject({ division_name: "Design Division", stats: { people: 1, active_projects: 1 } });
    expect(body.can_edit).toBe(true);
  });

  it("pending people are shown only to editors", async () => {
    expect((await getOrgView(admin as never)).people.map((p) => p.id)).toContain("u-new");
    h.canManage.mockResolvedValue(false);
    const view = await getOrgView({ ...admin, isAdmin: false } as never);
    expect(view.people.map((p) => p.id)).not.toContain("u-new");
    expect(view.can_edit).toBe(false);
  });
});

describe("POST /api/org/changes", () => {
  const move = { op: "move_person", user_id: "u2", department_id: "IT", expected_updated_at: T0.toISOString() };

  it("401 without a session", async () => {
    h.ctx.current = null;
    expect((await post({ reason: "restructure", ops: [move] })).status).toBe(401);
  });

  it("400 for bad JSON, a too-long reason, empty ops or unknown op", async () => {
    expect((await post("{bad")).status).toBe(400);
    expect((await post({ reason: "x".repeat(1001), ops: [move] })).status).toBe(400);
    expect((await post({ reason: "ok reason", ops: [] })).status).toBe(400);
    expect((await post({ reason: "ok reason", ops: [{ op: "drop_table" }] })).status).toBe(400);
    expect(h.db.$transaction).not.toHaveBeenCalled();
  });

  it("403 when the user cannot manage the org (nothing written)", async () => {
    h.canManage.mockResolvedValue(false);
    expect((await post({ reason: "restructure", ops: [move] })).status).toBe(403);
    expect(h.db.$transaction).not.toHaveBeenCalled();
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("409 with ids when a row changed since the draft opened", async () => {
    const res = await post({ reason: "restructure", ops: [{ ...move, expected_updated_at: "2026-11-01T00:00:00.000Z" }] });
    expect(res.status).toBe(409);
    expect((await res.json()).ids).toEqual(["u2"]);
    expect(h.db.user.update).not.toHaveBeenCalled();
  });

  it("422 with issues when the result breaks a rule", async () => {
    const res = await post({ reason: "restructure", ops: [{ op: "move_node", department_id: "DIV", parent: "IT" }] });
    expect(res.status).toBe(422);
    expect((await res.json()).issues.map((i: { code: string }) => i.code)).toContain("cycle");
    expect(h.db.department.update).not.toHaveBeenCalled();
  });

  it("400 when nothing actually changes", async () => {
    expect((await post({ reason: "restructure", ops: [{ op: "move_person", user_id: "u1", department_id: "IT" }] })).status).toBe(400);
  });

  it("saves in one locked transaction and writes one audit row with the reason", async () => {
    const res = await post({ reason: "2027 restructure", ops: [move] });
    expect(res.status).toBe(200);
    expect(h.db.$transaction).toHaveBeenCalledTimes(1);
    expect(h.db.$executeRaw).toHaveBeenCalledTimes(1);
    expect(String((h.db.$executeRaw.mock.calls[0] as unknown as [TemplateStringsArray])[0].join("?"))).toContain("pg_advisory_xact_lock");
    expect(h.db.user.update).toHaveBeenCalledWith({ where: { id: "u2" }, data: { department_id: "IT" } });
    expect(h.invalidate).toHaveBeenCalled();
    expect(h.audit).toHaveBeenCalledTimes(1);
    expect(h.audit.mock.calls[0]).toEqual([
      admin,
      expect.objectContaining({ action: "UPDATE ORG STRUCTURE", entity_type: "department", reason: "2027 restructure" }),
    ]);
  });

  it("the reason is optional: saved with reason null", async () => {
    for (const body of [{ ops: [move] }, { reason: "   ", ops: [move] }]) {
      h.audit.mockClear();
      expect((await post(body)).status).toBe(200);
      expect((h.audit.mock.calls[0] as unknown as [unknown, Record<string, unknown>])[1]).toMatchObject({ reason: null });
    }
  });
});

describe("applyOrgChanges", () => {
  it("creates new units with real ids, nested new units included, and moves people into them", async () => {
    const r = await applyOrgChanges(admin as never, {
      reason: "new teams",
      ops: [
        { op: "create_node", temp_id: "new:a", name: "Software", node_type: "DEPARTMENT", parent: "DIV" },
        { op: "create_node", temp_id: "new:b", name: "Web Team", node_type: "TEAM", parent: "new:a" },
        { op: "move_person", user_id: "u1", department_id: "new:b" },
      ],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const a = r.created["new:a"];
    const b = r.created["new:b"];
    expect(a).toMatch(/^[0-9a-f-]{36}$/);
    expect(b).not.toBe(a);
    // สร้างแบบไม่มีแม่ก่อน แล้วค่อยตั้งแม่
    const created = h.db.department.create.mock.calls.map((c) => (c as unknown as [{ data: Record<string, unknown> }])[0].data);
    expect(created.map((d) => d.department_id).sort()).toEqual([a, b].sort());
    expect(created.every((d) => !("parent_department_id" in d))).toBe(true);
    expect(h.db.department.update).toHaveBeenCalledWith({ where: { department_id: b }, data: { parent_department_id: a } });
    expect(h.db.department.update).toHaveBeenCalledWith({ where: { department_id: a }, data: { parent_department_id: "DIV" } });
    expect(h.db.user.update).toHaveBeenCalledWith({ where: { id: "u1" }, data: { department_id: b } });
  });

  it("unsets old parents before setting new ones (no transient cycle)", async () => {
    // สลับ: MD เข้า IT ขณะที่ IT ออกจาก DIV ไปอยู่ใต้ MD ไม่ได้ (วงวน) → ใช้ IT ออกไประดับบน แล้ว MD เข้า IT
    const r = await applyOrgChanges(admin as never, {
      reason: "reshuffle",
      ops: [
        { op: "move_node", department_id: "IT", parent: null },
        { op: "move_node", department_id: "MD", parent: "IT" },
      ],
    });
    expect(r.ok).toBe(true);
    const calls = h.db.department.update.mock.calls.map((c) => (c as unknown as [{ where: { department_id: string }; data: Record<string, unknown> }])[0]);
    expect(calls[0]).toEqual({ where: { department_id: "IT" }, data: { parent_department_id: null } });
    expect(calls).toContainEqual({ where: { department_id: "MD" }, data: { parent_department_id: "IT" } });
  });

  it("saves canvas positions and new units' positions", async () => {
    const r = await applyOrgChanges(admin as never, {
      reason: "tidy chart",
      ops: [
        { op: "create_node", temp_id: "new:a", name: "QA", node_type: "TEAM", parent: "IT" },
        { op: "set_layout", positions: [{ department_id: "MD", x: 120, y: 340 }, { department_id: "new:a", x: 10, y: 20 }] },
      ],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(h.db.department.update).toHaveBeenCalledWith({
      where: { department_id: "MD" },
      data: expect.objectContaining({ layout_x: 120, layout_y: 340, name: "MD" }),
    });
    const created = (h.db.department.create.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data;
    expect(created).toMatchObject({ department_id: r.created["new:a"], layout_x: 10, layout_y: 20 });
    expect(r.changes.map((c) => c.kind).sort()).toEqual(["layout_changed", "node_created"]);
    expect((h.audit.mock.calls[0] as unknown as [unknown, { details: { meta: Record<string, unknown> } }])[1].details.meta).toMatchObject({
      layout_changed: true,
      created_units: 1,
    });
  });

  it("a layout-only change is not rejected as stale", async () => {
    const r = await applyOrgChanges(admin as never, { reason: "tidy chart", ops: [{ op: "set_layout", positions: [{ department_id: "IT", x: 1, y: 2 }] }] });
    expect(r).toMatchObject({ ok: true, changes: [expect.objectContaining({ kind: "layout_changed" })] });
  });

  it("forbidden does not open a transaction", async () => {
    h.canManage.mockResolvedValue(false);
    expect(await applyOrgChanges(admin as never, { reason: "x", ops: [] })).toEqual({ ok: false, reason: "forbidden" });
    expect(h.db.$transaction).not.toHaveBeenCalled();
  });
});

describe("orgAuditDetails", () => {
  it("builds a v2 diff with meta counts", () => {
    const d = orgAuditDetails(
      [
        { kind: "node_created", id: "new:a", subject: "QA", field: "created", before: null, after: "Team under IT" },
        { kind: "person_moved", id: "u1", subject: "Name u1", field: "unit", before: "IT", after: "QA" },
      ],
      3,
    );
    expect(d).toMatchObject({
      v: 2,
      changed_fields: ["QA · created", "Name u1 · unit"],
      before: { "Name u1 · unit": "IT" },
      after: { "QA · created": "Team under IT" },
      meta: { ops: 3, created_units: 1, moved_people: 1 },
    });
  });
});

describe("people: ranks and supervisors", () => {
  const seedPeople = () =>
    h.db.user.findMany.mockResolvedValue([
      user("m1", "IT", "member", { org_rank: "MANAGER" }),
      user("t1", "IT", "member", { org_rank: "TEAM_LEADER", supervisor_id: "m1" }),
      user("u1", "IT", "member", { supervisor_id: "t1" }),
      user("u2", "MD"),
    ]);
  const updates = () => h.db.user.update.mock.calls.map((c) => (c as unknown as [{ where: { id: string }; data: Record<string, unknown> }])[0]);

  it("view returns rank, supervisor and rank counts per unit", async () => {
    seedPeople();
    const view = await getOrgView(admin as never);
    expect(view.people.find((p) => p.id === "u1")).toMatchObject({ org_rank: "MEMBER", supervisor_id: "t1" });
    expect(view.nodes.find((n) => n.department_id === "IT")?.stats.ranks).toEqual({ MANAGER: 1, ASST_MANAGER: 0, TEAM_LEADER: 1, MEMBER: 1 });
  });

  it("set_rank and set_supervisor: clears the old supervisor first, then writes the new one, with audit counts", async () => {
    seedPeople();
    const r = await applyOrgChanges(admin as never, {
      ops: [
        { op: "set_rank", user_id: "t1", org_rank: "ASST_MANAGER" },
        { op: "set_supervisor", user_id: "u1", supervisor_id: "m1" },
      ],
    });
    expect(r.ok).toBe(true);
    const calls = updates();
    const clear = calls.findIndex((c) => c.where.id === "u1" && c.data.supervisor_id === null);
    const set = calls.findIndex((c) => c.where.id === "u1" && c.data.supervisor_id === "m1");
    expect(clear).toBeGreaterThanOrEqual(0);
    expect(set).toBeGreaterThan(clear);
    expect(calls).toContainEqual({ where: { id: "t1" }, data: { org_rank: "ASST_MANAGER" } });
    const meta = (h.audit.mock.calls[0] as unknown as [unknown, { details: { meta: Record<string, unknown> } }])[1].details.meta;
    expect(meta).toMatchObject({ rank_changes: 1, supervisor_changes: 1 });
  });

  it("422 for a supervisor with a lower rank or in another department", async () => {
    seedPeople();
    for (const op of [
      { op: "set_supervisor", user_id: "t1", supervisor_id: "u1" },
      { op: "set_supervisor", user_id: "u2", supervisor_id: "m1" },
    ]) {
      const res = await post({ ops: [op] });
      expect(res.status).toBe(422);
    }
    expect(h.db.user.update).not.toHaveBeenCalled();
  });

  it("moving a person to another department clears their supervisor and their reports' links", async () => {
    seedPeople();
    const r = await applyOrgChanges(admin as never, { ops: [{ op: "move_person", user_id: "t1", department_id: "MD" }] });
    expect(r.ok).toBe(true);
    const calls = updates();
    expect(calls).toContainEqual({ where: { id: "t1" }, data: { supervisor_id: null } });
    expect(calls).toContainEqual({ where: { id: "u1" }, data: { supervisor_id: null } });
    if (r.ok) expect(r.changes.filter((c) => c.kind === "supervisor_cleared").length).toBe(2);
  });
});

describe("GET /api/org/people/[id]", () => {
  const card = (over: Record<string, unknown> = {}) => ({
    id: "u1",
    name_en: "Name u1",
    name_th: "",
    nickname: null,
    position: "Engineer",
    email: "u1@co.th",
    role_system: "member",
    department_id: "IT",
    department: { name: "IT" },
    org_rank: "MEMBER",
    supervisor: { id: "t1", name_en: "Lead", name_th: "", nickname: null, role_system: "member" },
    _count: { subordinates: 0 },
    ...over,
  });
  const get = (id: string) => getPersonCard(new NextRequest(`http://localhost/api/org/people/${id}`), { params: Promise.resolve({ id }) });

  it("401 / 403 / 404", async () => {
    h.ctx.current = null;
    expect((await get("u1")).status).toBe(401);
    h.ctx.current = { ...admin, id: "u-new", role_system: "pending", isAdmin: false };
    expect((await get("u1")).status).toBe(403);
    h.ctx.current = admin;
    h.db.user.findUnique.mockResolvedValue(null);
    expect((await get("nope")).status).toBe(404);
  });

  it("returns email, supervisor and active task count without phone or permissions", async () => {
    h.db.user.findUnique.mockResolvedValue(card());
    h.db.taskAssignee.findMany.mockResolvedValue([{ task: { status: "In Progress" } }, { task: { status: "Done" } }, { task: { status: "Cancel" } }]);
    const res = await get("u1");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = (await res.json()).person;
    expect(body).toMatchObject({ email: "u1@co.th", supervisor: { id: "t1", name: "Lead" }, active_tasks: 1, org_rank: "MEMBER" });
    expect(body).not.toHaveProperty("phone");
    expect(body).not.toHaveProperty("role_system");
  });

  it("pending accounts are visible only to org editors", async () => {
    h.db.user.findUnique.mockResolvedValue(card({ id: "u-new", role_system: "pending" }));
    expect(await getOrgPersonCard(admin as never, "u-new")).not.toBe("not_found");
    h.canManage.mockResolvedValue(false);
    expect(await getOrgPersonCard({ ...admin, isAdmin: false } as never, "u-new")).toBe("not_found");
  });
});
