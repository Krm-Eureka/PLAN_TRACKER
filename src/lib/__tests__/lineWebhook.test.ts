import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * ทดสอบ POST /api/webhooks/line ทั้ง route (mock DB และ LINE API)
 * ครอบคลุม: บล็อกบัญชีที่ไม่ active, เชื่อมรหัส LINK แบบ atomic, event ล้มไม่กระทบ event อื่น,
 * ล้างสถานะแจ้งปัญหาที่ค้าง, แจ้งปัญหาข้ามโปรเจกต์ได้
 */
const h = vi.hoisted(() => {
  const tx = {
    lineLinkToken: { updateMany: vi.fn() },
    lineAccount: { deleteMany: vi.fn(async () => ({ count: 0 })), create: vi.fn(async () => ({})) },
  };
  return {
    tx,
    prisma: {
      lineAccount: { findUnique: vi.fn(), update: vi.fn(async () => ({})) },
      lineLinkToken: { findUnique: vi.fn() },
      project: { findMany: vi.fn(async () => [] as unknown[]) },
      task: { findMany: vi.fn(async () => []), findUnique: vi.fn(async (): Promise<{ status: string } | null> => null) },
      projectIssue: { findMany: vi.fn(async () => []) },
      $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    },
    reply: vi.fn(async () => true),
    unlinkRichMenu: vi.fn(async () => true),
    linkMainRichMenu: vi.fn(async () => true),
    createProjectIssue: vi.fn(),
    updateTaskStatusCore: vi.fn(),
    myTasksText: vi.fn(async () => "tasks"),
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: h.prisma }));
vi.mock("@/lib/permissions", () => ({}));
vi.mock("@/lib/logger", () => ({ audit: vi.fn(async () => {}) }));
vi.mock("@/lib/line", async (orig) => ({
  ...(await orig<typeof import("@/lib/line")>()),
  verifyLineSignature: () => true,
  replyLineMessage: h.reply,
  getLineUserProfile: vi.fn(async () => ({ displayName: "Tech" })),
}));
vi.mock("@/lib/lineAccess", () => ({
  cancelAdminContact: vi.fn(),
  forwardAdminContact: vi.fn(),
  isLineSuspended: vi.fn(async () => false),
  isUserLineSuspended: vi.fn(async () => false),
  linkMainRichMenu: h.linkMainRichMenu,
  pendingAdminContact: vi.fn(async () => null),
  startAdminContact: vi.fn(),
  unlinkRichMenu: h.unlinkRichMenu,
}));
vi.mock("@/lib/lineCommands", async (orig) => ({
  parseLineCommand: (await orig<typeof import("@/lib/lineCommands")>()).parseLineCommand,
  projectSummaryText: vi.fn(async () => "summary"),
  projectExists: vi.fn(async () => true),
  issueDetailText: vi.fn(async () => "issue"),
  cancelIssueText: vi.fn(async () => "cancel"),
  myTasksText: h.myTasksText,
  plansText: vi.fn(async () => "plans"),
  progressText: vi.fn(async () => "progress"),
}));
vi.mock("@/lib/issueService", () => ({
  createProjectIssue: h.createProjectIssue,
  updateProjectIssueStatus: vi.fn(),
}));
vi.mock("@/lib/taskStatusService", () => ({ updateTaskStatusCore: h.updateTaskStatusCore }));
vi.mock("@/lib/issueNotifyJob", () => ({
  digestTextForUser: vi.fn(async () => "digest"),
  myIssuesText: vi.fn(async () => "my issues"),
}));

import { NextRequest } from "next/server";
import { POST } from "@/app/api/webhooks/line/route";

const activeUser = { id: "u1", email: "u1@co.th", name_en: "U1", name_th: "", department_id: "IT", division: "", role_system: "member" };
const account = (over: Record<string, unknown> = {}) => ({
  id: "la1",
  line_user_id: "L1",
  suspended_at: null,
  pending_project_id: null,
  pending_expires_at: null,
  user: activeUser,
  ...over,
});

const textEvent = (text: string, id = "m1", userId = "L1") => ({
  type: "message",
  replyToken: "r",
  source: { type: "user", userId },
  message: { id, type: "text", text },
});
const postbackEvent = (data: string) => ({ type: "postback", replyToken: "r", source: { type: "user", userId: "L1" }, postback: { data } });

async function send(...events: unknown[]) {
  const req = new NextRequest("http://localhost/api/webhooks/line", {
    method: "POST",
    body: JSON.stringify({ events }),
    headers: { "x-line-signature": "sig" },
  });
  return POST(req);
}
const replyTexts = () =>
  (h.reply.mock.calls as unknown as [string, { text?: string }[]][]).flatMap((c) => c[1].map((m) => m.text || ""));

beforeEach(() => {
  vi.clearAllMocks();
  process.env.LINE_CHANNEL_SECRET = "secret";
  h.prisma.project.findMany.mockResolvedValue([]);
});

describe("inactive accounts are blocked in LINE", () => {
  it("pending user gets a no-access reply, the main menu is removed, and no command runs", async () => {
    h.prisma.lineAccount.findUnique.mockResolvedValue(account({ user: { ...activeUser, role_system: "pending" } }));
    await send(textEvent("งานวันนี้"));
    expect(replyTexts()[0]).toContain("ยังไม่มีสิทธิ์");
    expect(h.unlinkRichMenu).toHaveBeenCalledWith("L1");
    expect(h.myTasksText).not.toHaveBeenCalled();
  });

  it("pending user cannot use postback buttons either", async () => {
    h.prisma.lineAccount.findUnique.mockResolvedValue(account({ user: { ...activeUser, role_system: "pending" } }));
    await send(postbackEvent("action=task_status&taskId=t1&status=Done"));
    expect(h.updateTaskStatusCore).not.toHaveBeenCalled();
  });

  it("re-adding the OA does not give a pending user the main menu", async () => {
    h.prisma.lineAccount.findUnique.mockResolvedValue({ suspended_at: null, user: { id: "u1", role_system: "pending" } });
    await send({ type: "follow", replyToken: "r", source: { type: "user", userId: "L1" } });
    expect(h.linkMainRichMenu).not.toHaveBeenCalled();
    expect(h.unlinkRichMenu).toHaveBeenCalled();
  });
});

describe("LINK code", () => {
  const token = (role = "member") => ({
    id: "tok1",
    token: "LINK-ABCDEFGHJK",
    user_id: "u1",
    used_at: null,
    expires_at: new Date(Date.now() + 60_000),
    user: { ...activeUser, role_system: role },
  });

  it("a pending account cannot link", async () => {
    h.prisma.lineLinkToken.findUnique.mockResolvedValue(token("pending"));
    await send(textEvent("LINK-ABCDEFGHJK"));
    expect(h.prisma.$transaction).not.toHaveBeenCalled();
    expect(replyTexts()[0]).toContain("ยังไม่มีสิทธิ์");
  });

  it("links when the code is claimed exactly once", async () => {
    h.prisma.lineLinkToken.findUnique.mockResolvedValue(token());
    h.tx.lineLinkToken.updateMany.mockResolvedValue({ count: 1 });
    await send(textEvent("LINK-ABCDEFGHJK"));
    expect(h.tx.lineLinkToken.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ id: "tok1", used_at: null }) })
    );
    expect(h.tx.lineAccount.create).toHaveBeenCalled();
  });

  it("a code already claimed by a concurrent message does not link a second LINE account", async () => {
    h.prisma.lineLinkToken.findUnique.mockResolvedValue(token());
    h.tx.lineLinkToken.updateMany.mockResolvedValue({ count: 0 });
    await send(textEvent("LINK-ABCDEFGHJK"));
    expect(h.tx.lineAccount.deleteMany).not.toHaveBeenCalled();
    expect(h.tx.lineAccount.create).not.toHaveBeenCalled();
    expect(replyTexts()[0]).toContain("ถูกใช้ไปแล้ว");
  });
});

describe("event isolation", () => {
  it("one failing event does not stop the next one and the webhook still answers 200", async () => {
    h.prisma.lineAccount.findUnique
      .mockRejectedValueOnce(new Error("db hiccup"))
      .mockResolvedValueOnce(account());
    const res = await send(textEvent("งานวันนี้", "m1"), textEvent("งานวันนี้", "m2"));
    expect(res.status).toBe(200);
    expect(h.myTasksText).toHaveBeenCalledTimes(1);
  });
});

describe("pending issue draft is cleared by other commands", () => {
  const drafting = () => account({ pending_project_id: "p1", pending_expires_at: new Date(Date.now() + 60_000) });

  it("typing another command clears the draft", async () => {
    h.prisma.lineAccount.findUnique.mockResolvedValue(drafting());
    await send(textEvent("งานวันนี้"));
    expect(h.prisma.lineAccount.update).toHaveBeenCalledWith({
      where: { id: "la1" },
      data: { pending_project_id: null, pending_expires_at: null },
    });
  });

  it("pressing a non-issue button clears the draft", async () => {
    h.prisma.lineAccount.findUnique.mockResolvedValue(drafting());
    h.updateTaskStatusCore.mockResolvedValue({ ok: false, message: "x" });
    await send(postbackEvent("action=task_status&taskId=t1&status=Done"));
    expect(h.prisma.lineAccount.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { pending_project_id: null, pending_expires_at: null } })
    );
  });

  it("picking a project (issue flow) does not clear it first", async () => {
    h.prisma.lineAccount.findUnique.mockResolvedValue(drafting());
    h.prisma.project.findMany.mockResolvedValue([
      { id: "p2", project_code: "26M004", project_name: "Line 4", client_name: null, manager_id: null, status: "In Progress" },
    ]);
    await send(postbackEvent("action=pick_issue_project&projectId=p2"));
    const calls = (h.prisma.lineAccount.update.mock.calls as unknown as [{ data: { pending_project_id: unknown } }][]).map(
      (c) => c[0].data.pending_project_id
    );
    expect(calls).toEqual(["p2"]);
  });
});

describe("reporting issues on any active project", () => {
  it("a technician can report on a project they are not assigned to", async () => {
    h.prisma.lineAccount.findUnique.mockResolvedValue(account());
    h.prisma.project.findMany.mockResolvedValue([
      { id: "p9", project_code: "26M004", project_name: "Other dept line", client_name: null, manager_id: "someone", status: "In Progress" },
    ]);
    h.createProjectIssue.mockResolvedValue({ ok: true, issue: { issue_code: "ISS-1", project_code: "26M004", project_name: "x", description: "d", status: "Open" } });
    await send(textEvent("26M004 มอเตอร์ดัง"));
    expect(h.createProjectIssue).toHaveBeenCalledWith(expect.objectContaining({ projectIdOrCode: "p9", description: "มอเตอร์ดัง" }));
  });
});

describe("phase 7: stale buttons and non-text messages", () => {
  it("an old card button does not reopen a task that is already Done", async () => {
    h.prisma.lineAccount.findUnique.mockResolvedValue(account());
    h.prisma.task.findUnique.mockResolvedValue({ status: "Done" });
    await send(postbackEvent("action=task_status&taskId=t1&status=In%20Progress"));
    expect(h.updateTaskStatusCore).not.toHaveBeenCalled();
    expect(replyTexts()[0]).toContain("ปิดไปแล้ว");
  });

  it("an open task still updates from the button", async () => {
    h.prisma.lineAccount.findUnique.mockResolvedValue(account());
    h.prisma.task.findUnique.mockResolvedValue({ status: "In Progress" });
    h.updateTaskStatusCore.mockResolvedValue({ ok: false, message: "x" });
    await send(postbackEvent("action=task_status&taskId=t1&status=Done"));
    expect(h.updateTaskStatusCore).toHaveBeenCalled();
  });

  it("a sticker/voice clip while reporting an issue gets a 'text only' reply", async () => {
    h.prisma.lineAccount.findUnique.mockResolvedValue(
      account({ pending_project_id: "p1", pending_expires_at: new Date(Date.now() + 60_000) })
    );
    await send({ type: "message", replyToken: "r", source: { type: "user", userId: "L1" }, message: { id: "m9", type: "audio" } });
    expect(replyTexts()[0]).toContain("ยังไม่รองรับการเก็บคลิปเสียง");
    expect(replyTexts()[0]).toContain("ยกเลิก");
    expect(h.createProjectIssue).not.toHaveBeenCalled();
  });

  it("a photo outside the issue flow gets a 'not supported yet' reply (was silent)", async () => {
    h.prisma.lineAccount.findUnique.mockResolvedValue(account());
    await send({ type: "message", replyToken: "r", source: { type: "user", userId: "L1" }, message: { id: "m8", type: "image" } });
    expect(replyTexts()[0]).toContain("ยังไม่รองรับการเก็บรูปภาพ");
    expect(replyTexts()[0]).toContain("แจ้งปัญหา");
  });

  it("outside the issue flow a sticker is still ignored quietly", async () => {
    h.prisma.lineAccount.findUnique.mockResolvedValue(account());
    await send({ type: "message", replyToken: "r", source: { type: "user", userId: "L1" }, message: { id: "m9", type: "sticker" } });
    expect(h.reply).not.toHaveBeenCalled();
  });
});
