import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockProject,
  mockCreate,
  mockFindIssueUnique,
  mockFindIssueFirst,
  mockUpdateIssue,
} = vi.hoisted(() => ({
  mockProject: {
    id: "proj-1",
    project_code: "26M018",
    project_name: "Assembly Machine",
    manager_id: "u-mgr",
    department: "AS",
  },
  mockCreate: vi.fn(async ({ data }: any) => ({
    ...data,
    created_at: new Date("2026-11-27T04:00:00Z"),
  })),
  mockFindIssueUnique: vi.fn(),
  mockFindIssueFirst: vi.fn(),
  mockUpdateIssue: vi.fn(async ({ where, data }: any) => ({
    id: where.id,
    issue_code: "ISS-261127-0001",
    ...data,
  })),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    project: {
      findFirst: vi.fn(async () => mockProject),
    },
    projectIssue: {
      findUnique: mockFindIssueUnique,
      findFirst: mockFindIssueFirst,
      create: mockCreate,
      update: mockUpdateIssue,
    },
  },
}));

vi.mock("@/lib/issueNotifyJob", () => ({
  notifyNewIssue: vi.fn(async () => {}),
}));

const mockAudit = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => {}));
vi.mock("@/lib/logger", () => ({
  logActivity: vi.fn(async () => {}),
  audit: mockAudit,
}));

vi.mock("@/lib/permissions", () => ({
  // บัญชีในเทสต์นี้ active เสมอ
  isActiveContext: vi.fn((c: unknown) => Boolean(c)),
  filterProjectsByDepartment: vi.fn(async (ctx: any, projects: any[]) =>
    ctx.department === "AS" || ctx.isAdmin ? projects : []
  ),
  // จำลอง: เฉพาะผู้รับผิดชอบหลัก (manager) หรือ admin แก้โปรเจกต์ได้
  canEditProject: vi.fn(async (ctx: any, project: any) =>
    ctx.isAdmin || ctx.id === project.manager_id
  ),
}));

import {
  MAX_ISSUE_DESCRIPTION_LENGTH,
  normalizeIssueStatus,
  createProjectIssue,
  updateProjectIssueStatus,
  isActiveReporter,
} from "../issueService";
import type { SessionContext } from "@/lib/permissions";

const asUserCtx: SessionContext = {
  id: "u-as-1",
  token: "",
  email: "as1@eurekaautomation.co.th",
  name_en: "AS Staff",
  name_th: "พนักงาน AS",
  department: "AS",
  
  role_system: "member",
  isAdmin: false,
};

const otherDeptCtx: SessionContext = {
  ...asUserCtx,
  id: "u-hr-1",
  email: "hr@eurekaautomation.co.th",
  department: "HR",
};

describe("normalizeIssueStatus", () => {
  it("normalizes aliases and rejects unknown statuses", () => {
    expect(normalizeIssueStatus("open")).toBe("Open");
    expect(normalizeIssueStatus("in_progress")).toBe("In Progress");
    expect(normalizeIssueStatus("done")).toBe("Resolved");
    expect(normalizeIssueStatus("closed")).toBe("Closed");
    expect(normalizeIssueStatus("invalid")).toBeNull();
  });
});

describe("createProjectIssue", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFindIssueUnique.mockResolvedValue(null);
  });

  it("creates an issue for visible project without altering Master Plan", async () => {
    const res = await createProjectIssue({
      ctx: asUserCtx,
      projectIdOrCode: "26M018",
      description: "มอเตอร์มีเสียงดัง",
      source: "LINE",
      lineMessageId: "line-msg-1",
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.deduplicated).toBe(false);
      expect(res.issue.project_code).toBe("26M018");
      expect(res.issue.status).toBe("Open");
      expect(res.issue.source).toBe("LINE");
    }
    expect(mockCreate).toHaveBeenCalledTimes(1);
  });

  it("deduplicates repeated LINE webhook deliveries by lineMessageId", async () => {
    mockFindIssueUnique.mockResolvedValueOnce({
      id: "iss-existing",
      issue_code: "ISS-261127-AAAA",
      project_id: "proj-1",
      reporter_name: "พนักงาน AS",
      description: "มอเตอร์มีเสียงดัง",
      status: "Open",
      source: "LINE",
      created_at: new Date("2026-11-27T04:00:00Z"),
      project: mockProject,
    });

    const res = await createProjectIssue({
      ctx: asUserCtx,
      projectIdOrCode: "26M018",
      description: "มอเตอร์มีเสียงดัง",
      source: "LINE",
      lineMessageId: "line-msg-dup",
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.deduplicated).toBe(true);
      expect(res.issue.id).toBe("iss-existing");
    }
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("allows reporting issues on another department's project (cross-department)", async () => {
    mockFindIssueUnique.mockResolvedValue(null);
    const res = await createProjectIssue({
      ctx: otherDeptCtx,
      projectIdOrCode: "26M018",
      description: "เครื่องหยุดที่ไลน์ HR",
      source: "WEB",
      severity: "stop",
    });
    expect(res.ok).toBe(true);
    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ severity: "stop" }) })
    );
  });

  it("rejects descriptions exceeding MAX_ISSUE_DESCRIPTION_LENGTH", async () => {
    const res = await createProjectIssue({
      ctx: asUserCtx,
      projectIdOrCode: "26M018",
      description: "x".repeat(MAX_ISSUE_DESCRIPTION_LENGTH + 1),
      source: "LINE",
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(400);
    expect(mockCreate).not.toHaveBeenCalled();
  });
});

describe("updateProjectIssueStatus", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("sets resolved_at when a project editor marks it Resolved", async () => {
    mockFindIssueFirst.mockResolvedValueOnce({
      id: "iss-1",
      issue_code: "ISS-261127-0001",
      project_id: "proj-1",
      status: "Open",
      resolved_at: null,
      reported_by_id: "u-as-1",
      project: mockProject,
    });

    const res = await updateProjectIssueStatus({
      ctx: { ...asUserCtx, id: "u-mgr" },
      issueIdOrCode: "iss-1",
      newStatus: "Resolved",
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.issue.status).toBe("Resolved");
      expect(res.issue.resolved_at).toBeInstanceOf(Date);
    }
  });

  it("forbids a viewer who is neither reporter nor project editor", async () => {
    mockFindIssueFirst.mockResolvedValueOnce({
      id: "iss-2",
      issue_code: "ISS-261127-0002",
      project_id: "proj-1",
      status: "Open",
      resolved_at: null,
      reported_by_id: "u-someone-else",
      project: mockProject,
    });

    const res = await updateProjectIssueStatus({
      ctx: asUserCtx,
      issueIdOrCode: "iss-2",
      newStatus: "Closed",
    });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(403);
    expect(mockUpdateIssue).not.toHaveBeenCalled();
  });

  it("allows the project's main responsible person to change status", async () => {
    mockFindIssueFirst.mockResolvedValueOnce({
      id: "iss-3",
      issue_code: "ISS-261127-0003",
      project_id: "proj-1",
      status: "Open",
      resolved_at: null,
      reported_by_id: "u-someone-else",
      project: mockProject,
    });

    const res = await updateProjectIssueStatus({
      ctx: { ...asUserCtx, id: "u-mgr" },
      issueIdOrCode: "iss-3",
      newStatus: "In Progress",
    });

    expect(res.ok).toBe(true);
  });
});

describe("reporter rights need an active account", () => {
  beforeEach(() => vi.clearAllMocks());

  it("a reporter demoted to pending can no longer change their issue", async () => {
    mockFindIssueFirst.mockResolvedValueOnce({
      id: "iss-4",
      issue_code: "ISS-261127-0004",
      project_id: "proj-1",
      status: "Open",
      resolved_at: null,
      reported_by_id: "u-as-1",
      project: mockProject,
    });
    const res = await updateProjectIssueStatus({
      ctx: { ...asUserCtx, role_system: "pending" },
      issueIdOrCode: "iss-4",
      newStatus: "Closed",
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(403);
    expect(mockUpdateIssue).not.toHaveBeenCalled();
  });

  it("isActiveReporter", () => {
    expect(isActiveReporter(asUserCtx, "u-as-1")).toBe(true);
    expect(isActiveReporter(asUserCtx, null)).toBe(false);
    expect(isActiveReporter({ ...asUserCtx, id: "" }, "")).toBe(false);
    expect(isActiveReporter({ ...asUserCtx, role_system: "pending" }, "u-as-1")).toBe(false);
  });
});

describe("createProjectIssue unique conflicts", () => {
  const p2002 = (target: string[]) => Object.assign(new Error("Unique constraint failed"), { code: "P2002", meta: { target } });

  beforeEach(() => {
    vi.clearAllMocks();
    mockFindIssueUnique.mockResolvedValue(null);
  });

  it("a concurrent LINE redelivery returns the issue that won the race instead of failing", async () => {
    mockCreate.mockRejectedValueOnce(p2002(["line_message_id"]));
    mockFindIssueUnique
      .mockResolvedValueOnce(null) // pre-check: not there yet
      .mockResolvedValueOnce({
        id: "iss-won",
        issue_code: "ISS-261127-9999",
        project_id: "proj-1",
        project: mockProject,
        reporter_name: "x",
        description: "d",
        status: "Open",
        source: "LINE",
        created_at: new Date(),
      });
    const res = await createProjectIssue({ ctx: asUserCtx, projectIdOrCode: "26M018", description: "d", source: "LINE", lineMessageId: "m-race" });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.deduplicated).toBe(true);
      expect(res.issue.id).toBe("iss-won");
    }
  });

  it("retries with a new code when the random issue code collides", async () => {
    mockCreate.mockRejectedValueOnce(p2002(["issue_code"]));
    const res = await createProjectIssue({ ctx: asUserCtx, projectIdOrCode: "26M018", description: "d", source: "WEB" });
    expect(res.ok).toBe(true);
    expect(mockCreate).toHaveBeenCalledTimes(2);
    const codes = mockCreate.mock.calls.map((c: any) => c[0].data.issue_code);
    expect(codes[0]).toMatch(/^ISS-\d{6}-[0-9A-F]{4}$/);
  });

  it("other database errors still surface", async () => {
    mockCreate.mockRejectedValueOnce(new Error("connection lost"));
    await expect(
      createProjectIssue({ ctx: asUserCtx, projectIdOrCode: "26M018", description: "d", source: "WEB" })
    ).rejects.toThrow("connection lost");
  });
});


describe("issue state rules (phase 7)", () => {
  const issue = (over: Record<string, unknown> = {}) => ({
    id: "iss-9",
    issue_code: "ISS-261127-0009",
    project_id: "proj-1",
    status: "Open",
    resolved_at: null,
    acknowledged_at: null,
    resolution_note: null,
    reported_by_id: "u-as-1",
    project: mockProject,
    ...over,
  });
  const lastData = () => (mockUpdateIssue.mock.calls.at(-1) as any)[0].data;

  beforeEach(() => vi.clearAllMocks());

  it("a reporter without project rights cannot acknowledge or resolve their own issue", async () => {
    for (const st of ["In Progress", "Resolved"]) {
      mockFindIssueFirst.mockResolvedValueOnce(issue());
      const res = await updateProjectIssueStatus({ ctx: asUserCtx, issueIdOrCode: "iss-9", newStatus: st });
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.status).toBe(403);
    }
    expect(mockUpdateIssue).not.toHaveBeenCalled();
  });

  it("a reporter can still close (cancel) their own open issue — not counted as resolved", async () => {
    mockFindIssueFirst.mockResolvedValueOnce(issue());
    const res = await updateProjectIssueStatus({ ctx: asUserCtx, issueIdOrCode: "iss-9", newStatus: "Closed" });
    expect(res.ok).toBe(true);
    expect(lastData()).toMatchObject({ status: "Closed", resolved_at: null, acknowledged_at: null });
  });

  it("LINE 'ยกเลิก' by an editor-reporter is also not counted as resolved", async () => {
    mockFindIssueFirst.mockResolvedValueOnce(issue({ reported_by_id: "u-mgr" }));
    await updateProjectIssueStatus({ ctx: { ...asUserCtx, id: "u-mgr" }, issueIdOrCode: "iss-9", newStatus: "Closed", cancelled: true });
    expect(lastData().resolved_at).toBeNull();
  });

  it("the project team acknowledging sets acknowledged_at once", async () => {
    mockFindIssueFirst.mockResolvedValueOnce(issue());
    await updateProjectIssueStatus({ ctx: { ...asUserCtx, id: "u-mgr" }, issueIdOrCode: "iss-9", newStatus: "In Progress" });
    expect(lastData().acknowledged_at).toBeInstanceOf(Date);
  });

  it("setting the same status again writes nothing (double tap)", async () => {
    mockFindIssueFirst.mockResolvedValueOnce(issue({ status: "In Progress" }));
    const res = await updateProjectIssueStatus({ ctx: { ...asUserCtx, id: "u-mgr" }, issueIdOrCode: "iss-9", newStatus: "in_progress" });
    expect(res.ok).toBe(true);
    expect(mockUpdateIssue).not.toHaveBeenCalled();
  });
});

describe("activity log (phase 8)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFindIssueUnique.mockResolvedValue(null);
  });

  it("issues reported from LINE are logged with source LINE and the issue id", async () => {
    await createProjectIssue({ ctx: asUserCtx, projectIdOrCode: "26M018", description: "มอเตอร์ดัง", source: "LINE" });
    expect(mockAudit).toHaveBeenCalledWith(
      asUserCtx,
      expect.objectContaining({ action: "CREATE ISSUE", entity_type: "issue", source: "LINE" })
    );
  });

  it("status changes record before → after and the channel", async () => {
    mockFindIssueFirst.mockResolvedValueOnce({
      id: "iss-7", issue_code: "ISS-261127-0007", project_id: "proj-1", status: "Open",
      resolved_at: null, acknowledged_at: null, resolution_note: null, reported_by_id: "x", project: mockProject,
    });
    await updateProjectIssueStatus({ ctx: { ...asUserCtx, id: "u-mgr" }, issueIdOrCode: "iss-7", newStatus: "In Progress", source: "LINE" });
    expect(mockAudit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: "UPDATE ISSUE STATUS",
        entity_id: "iss-7",
        source: "LINE",
        details: expect.objectContaining({ status: { from: "Open", to: "In Progress" } }),
      })
    );
  });
});

describe("createProjectIssue rejects inactive accounts", () => {
  it("pending / unregistered accounts get 403 before any lookup or write", async () => {
    const { isActiveContext } = await import("@/lib/permissions");
    vi.mocked(isActiveContext).mockReturnValueOnce(false);
    const res = await createProjectIssue({
      ctx: { ...asUserCtx, role_system: "pending" },
      projectIdOrCode: "26M018",
      description: "x",
      source: "WEB",
    });
    expect(res).toMatchObject({ ok: false, status: 403 });
    expect(mockCreate).not.toHaveBeenCalled();
  });
});
