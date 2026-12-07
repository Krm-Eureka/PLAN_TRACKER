import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * - ลบโปรเจกต์ / ลบ role → ล้าง cache สิทธิ์ทันที (ไม่รอ TTL)
 * - backfill ลูกค้า: apply จริงต้องมี audit, preview ไม่มี
 */
const h = vi.hoisted(() => ({
  invalidate: vi.fn(),
  audit: vi.fn(async () => undefined),
  ctx: {
    id: "u-admin",
    token: "",
    email: "a@co.th",
    department: "IT",
    role_system: "admin",
    isAdmin: true,
  },
}));

const { tx, db } = vi.hoisted(() => {
  const tx = {
    customer: { create: vi.fn(async () => ({ id: "c-new" })) },
    project: { updateMany: vi.fn(async () => ({ count: 2 })) },
  };
  const db = {
    role: { findUnique: vi.fn(), delete: vi.fn(async () => ({})) },
    user: { count: vi.fn(async () => 0) },
    project: {
      findFirst: vi.fn(),
      findMany: vi.fn(async () => [
        { id: "p1", project_code: "26M001", client_name: "ACME Co." },
        { id: "p2", project_code: "26M002", client_name: "ACME Co." },
      ]),
      delete: vi.fn(async () => ({})),
    },
    task: { count: vi.fn(async () => 3) },
    projectIssue: { count: vi.fn(async () => 1) },
    plan: { count: vi.fn(async () => 0) },
    customer: { findMany: vi.fn(async () => []) },
    $transaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) =>
      fn(tx),
    ),
  };
  return { tx, db };
});

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/logger", () => ({
  audit: h.audit,
  changedFields: vi.fn(() => ({})),
}));
vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
}));
vi.mock("@/lib/adminGuard", async (orig) => {
  const real = await orig<typeof import("@/lib/adminGuard")>();
  return { ...real, requireUserAdmin: vi.fn(async () => ({ ctx: h.ctx })) };
});
vi.mock("@/lib/permissions", async (orig) => {
  const real = await orig<typeof import("@/lib/permissions")>();
  return {
    ...real,
    getSessionContext: vi.fn(async () => h.ctx),
    getRolePermissions: vi.fn(async () => ({
      viewScope: "GLOBAL",
      projectEditScope: "GLOBAL",
      taskEditScope: "GLOBAL",
      userManageScope: "GLOBAL",
    })),
    invalidateProjectAccessCache: h.invalidate,
  };
});

import { DELETE as deleteRole } from "@/app/api/roles/[id]/route";
import { DELETE as deleteProject } from "@/app/api/projects/[id]/route";
import { POST as backfill } from "@/app/api/customers/backfill/route";

const params = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => vi.clearAllMocks());

describe("permission cache is cleared on deletes", () => {
  it("DELETE /api/roles/[id]", async () => {
    db.role.findUnique.mockResolvedValueOnce({
      id: "r1",
      role_name: "old-role",
    });
    const res = await deleteRole(
      new NextRequest("http://localhost/api/roles/r1", { method: "DELETE" }),
      params("r1"),
    );
    expect(res.status).toBe(200);
    expect(h.invalidate).toHaveBeenCalledTimes(1);
  });

  it("a role still in use is not deleted and the cache is untouched", async () => {
    db.role.findUnique.mockResolvedValueOnce({ id: "r1", role_name: "member" });
    db.user.count.mockResolvedValueOnce(2);
    const res = await deleteRole(
      new NextRequest("http://localhost/api/roles/r1", { method: "DELETE" }),
      params("r1"),
    );
    expect(res.status).toBe(409);
    expect(h.invalidate).not.toHaveBeenCalled();
  });

  it("DELETE /api/projects/[id]", async () => {
    db.project.findFirst.mockResolvedValueOnce({
      id: "p1",
      project_code: "26M001",
      project_name: "X",
    });
    const res = await deleteProject(
      new NextRequest("http://localhost/api/projects/p1", { method: "DELETE" }),
      params("p1"),
    );
    expect(res.status).toBe(200);
    expect(db.project.delete).toHaveBeenCalled();
    expect(h.invalidate).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/customers/backfill audit", () => {
  const call = (body: unknown) =>
    backfill(
      new NextRequest("http://localhost/api/customers/backfill", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    );

  it("preview (apply false) writes nothing and logs nothing", async () => {
    const res = await call({ apply: false });
    expect(res.status).toBe(200);
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("apply true is audited with the counts", async () => {
    const res = await call({ apply: true });
    expect(res.status).toBe(200);
    expect(h.audit).toHaveBeenCalledWith(
      h.ctx,
      expect.objectContaining({
        action: "BACKFILL CUSTOMERS",
        entity_type: "customer",
        details: expect.objectContaining({
          after: { created_customers: 1, linked_projects: 2 },
        }),
      }),
    );
  });
});
