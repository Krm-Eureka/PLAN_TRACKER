import { audit } from "@/lib/logger";
import {
  cancelAdminContact,
  forwardAdminContact,
  isLineSuspended,
  isUserLineSuspended,
  linkMainRichMenu,
  pendingAdminContact,
  startAdminContact,
  unlinkRichMenu,
} from "@/lib/lineAccess";
import {
  parseLineCommand,
  projectSummaryText,
  projectExists,
  issueDetailText,
  cancelIssueText,
  myTasksText,
  plansText,
  progressText,
} from "@/lib/lineCommands";
import { matchSpokenProjectCode } from "@/lib/spokenCode";
import { projectCodeKey } from "@/utils/projectCode";
import { NextRequest, NextResponse } from "next/server";
import { v7 as uuidv7 } from "uuid";
import { prisma } from "@/lib/prisma";
import { checkRateLimit } from "@/lib/limitService";
import { type SessionContext } from "@/lib/permissions";
import { isActiveAccount } from "@/lib/roles";
import { updateTaskStatusCore } from "@/lib/taskStatusService";
import { createProjectIssue, updateProjectIssueStatus } from "@/lib/issueService";
import { digestTextForUser, myIssuesText } from "@/lib/issueNotifyJob";
import { isDoneStatus, isCancelStatus } from "@/constants/status";
import {
  verifyLineSignature,
  parseLinkCode,
  parseProjectIssueInput,
  parsePostbackData,
  buildLineSessionContext,
  buildHelpReply,
  buildProjectQuickReply,
  buildProjectSearchResults,
  searchIssueProjects,
  splitProjectAndDetails,
  looksLikeProjectCode,
  similarProjectCodes,
  buildCodeNotFoundReply,
  buildProjectNotFoundReply,
  buildHelpImageReply,
  buildNotLinkedReply,
  buildContactAdminReply,
  buildContactLimitReply,
  buildContactResultReply,
  buildSuspendedReply,
  ISSUE_SEARCH_PENDING,
  ISSUE_FLOW_POSTBACKS,
  lineErrorText,
  reportableIssueProjects,
  type IssueProjectOption,
  buildMyTasksCarousel,
  buildIssueCreatedReply,
  replyLineMessage,
  getLineUserProfile,
  type LineWebhookEvent,
} from "@/lib/line";
import { assignedToUserWhere } from "@/lib/taskAssignees";

const PENDING_PROJECT_TTL_MS = 10 * 60 * 1000;

/** โปรเจกต์ที่แจ้งปัญหาได้ (ทุกโปรเจกต์ที่ยังไม่ยกเลิก — ดู reportableIssueProjects) */
async function getReportableProjects() {
  const allProjects = await prisma.project.findMany({
    select: {
      id: true,
      project_code: true,
      project_name: true,
      client_name: true,
      manager_id: true,
      status: true,
    },
    orderBy: { updated_at: "desc" },
  });
  return reportableIssueProjects(allProjects);
}

type VisibleIssueProject = ReturnType<typeof reportableIssueProjects>[number];

/** ล้างสถานะ "กำลังแจ้งปัญหา" ที่ค้าง (เมื่อผู้ใช้ไปทำคำสั่งอื่น) */
async function clearPending(lineAccount: { id: string; pending_project_id: string | null }) {
  if (!lineAccount.pending_project_id) return;
  await prisma.lineAccount.update({
    where: { id: lineAccount.id },
    data: { pending_project_id: null, pending_expires_at: null },
  });
  lineAccount.pending_project_id = null;
}

/** ข้อความ LINE ที่เป็นไฟล์สื่อ (ยังไม่รองรับการเก็บ) */
const MEDIA_MESSAGE_TYPES: ReadonlySet<string> = new Set(["image", "video", "audio", "file"]);
const MEDIA_LABEL: Record<string, string> = { image: "รูปภาพ", video: "วิดีโอ", audio: "คลิปเสียง", file: "ไฟล์" };

const NOT_ACTIVE_REPLY = {
  type: "text" as const,
  text: "บัญชีของคุณยังไม่มีสิทธิ์ใช้งานระบบ กด 'ติดต่อผู้ดูแลระบบ' เพื่อขอสิทธิ์ครับ",
};

/**
 * โปรเจกต์ที่น่าจะเกี่ยวกับผู้ใช้ (ใช้เป็นปุ่มลัด แทนการโชว์โปรเจกต์ทั้งหมด)
 * ลำดับ: มีงานค้างที่ได้รับมอบหมาย > เป็นผู้รับผิดชอบหลัก > เคยแจ้งปัญหาล่าสุด
 */
async function getSuggestedIssueProjects(
  ctx: SessionContext,
  visible: VisibleIssueProject[],
  limit = 8
): Promise<IssueProjectOption[]> {
  const [myTasks, myIssues] = await Promise.all([
    prisma.task.findMany({
      where: assignedToUserWhere(ctx.id),
      select: { project_id: true, assignee_id: true, status: true },
      orderBy: { updated_at: "desc" },
      take: 200,
    }),
    prisma.projectIssue.findMany({
      where: { reported_by_id: ctx.id },
      select: { project_id: true },
      orderBy: { created_at: "desc" },
      take: 20,
    }),
  ]);

  const ordered: string[] = [];
  const push = (id?: string | null) => {
    if (id && !ordered.includes(id)) ordered.push(id);
  };
  myTasks
    .filter(
      (t) =>
        (t.assignee_id || "").split(",").map((x) => x.trim()).includes(ctx.id) &&
        !isDoneStatus(t.status) &&
        !isCancelStatus(t.status)
    )
    .forEach((t) => push(t.project_id));
  visible.filter((p) => p.manager_id === ctx.id && !p.isDone).forEach((p) => push(p.id));
  myIssues.forEach((i) => push(i.project_id));

  const byId = new Map(visible.map((p) => [p.id, p]));
  return ordered
    .map((id) => byId.get(id))
    .filter((p): p is VisibleIssueProject => Boolean(p))
    .slice(0, limit);
}

async function setPending(lineAccountId: string, value: string | null) {
  await prisma.lineAccount.update({
    where: { id: lineAccountId },
    data: {
      pending_project_id: value,
      pending_expires_at: value ? new Date(Date.now() + PENDING_PROJECT_TTL_MS) : null,
    },
  });
}

async function replyProjectPicked(
  lineAccountId: string,
  picked: IssueProjectOption,
  replyToken?: string
) {
  await setPending(lineAccountId, picked.id);
  await replyLineMessage(replyToken, [
    {
      type: "text",
      text: `เลือกโปรเจกต์ ${picked.project_code} (${picked.project_name}) แล้ว\nพิมพ์หรือกดไมโครโฟนพูดรายละเอียดปัญหาส่งมาได้เลยครับ (หรือกด 'ยกเลิก')`,
      quickReply: {
        items: [
          {
            type: "action",
            action: { type: "message", label: "ยกเลิก", text: "ยกเลิก" },
          },
        ],
      },
    },
  ]);
}

async function handleLinkCode(
  lineUserId: string,
  code: string,
  replyToken?: string
) {
  const tokenRecord = await prisma.lineLinkToken.findUnique({
    where: { token: code },
    include: { user: true },
  });

  if (!tokenRecord || tokenRecord.used_at || tokenRecord.expires_at < new Date()) {
    await replyLineMessage(replyToken, [
      {
        type: "text",
        text: "รหัสเชื่อมต่อไม่ถูกต้องหรือหมดอายุแล้ว กรุณากดสร้างรหัสใหม่ที่หน้า Settings บนเว็บครับ",
      },
    ]);
    return;
  }

  // ถูกระงับ (ทั้งตัว LINE นี้ หรือบัญชีในระบบ) → เชื่อมเองไม่ได้
  if ((await isLineSuspended(lineUserId)) || (await isUserLineSuspended(tokenRecord.user_id))) {
    await replyLineMessage(replyToken, [buildSuspendedReply()]);
    return;
  }

  // บัญชีที่ยังไม่ได้รับสิทธิ์ (pending) หรือถูกลดสิทธิ์ → เชื่อม LINE ไม่ได้
  if (!isActiveAccount(tokenRecord.user.id, tokenRecord.user.role_system)) {
    await replyLineMessage(replyToken, [NOT_ACTIVE_REPLY]);
    return;
  }

  const profile = await getLineUserProfile(lineUserId);

  // ใช้รหัสแบบ atomic: claim ด้วยเงื่อนไข "ยังไม่ถูกใช้ + ยังไม่หมดอายุ" ในธุรกรรมเดียวกับการเชื่อม
  // ถ้ามีสองข้อความใช้รหัสเดียวกันพร้อมกัน จะมีแค่รายการเดียวที่ claim สำเร็จ
  const claimed = await prisma.$transaction(async (tx) => {
    const claim = await tx.lineLinkToken.updateMany({
      where: { id: tokenRecord.id, used_at: null, expires_at: { gt: new Date() } },
      data: { used_at: new Date() },
    });
    if (claim.count !== 1) return false;
    // Ensure line_user_id is detached from any previous user if re-binding
    await tx.lineAccount.deleteMany({
      where: {
        OR: [{ line_user_id: lineUserId }, { user_id: tokenRecord.user_id }],
      },
    });
    await tx.lineAccount.create({
      data: {
        id: uuidv7(),
        user_id: tokenRecord.user_id,
        line_user_id: lineUserId,
        display_name: profile.displayName || null,
        linked_at: new Date(),
      },
    });
    return true;
  });
  if (!claimed) {
    await replyLineMessage(replyToken, [
      { type: "text", text: "รหัสเชื่อมต่อนี้ถูกใช้ไปแล้วหรือหมดอายุ กรุณากดสร้างรหัสใหม่ที่หน้า Settings บนเว็บครับ" },
    ]);
    return;
  }

  await linkMainRichMenu(lineUserId);
  await audit(
    { id: tokenRecord.user.id, email: tokenRecord.user.email, name_en: tokenRecord.user.name_en, name_th: tokenRecord.user.name_th },
    { action: "LINE CONNECT", entity_type: "line", entity_id: tokenRecord.user.id, label: profile.displayName || "LINE", details: { method: "LINK code" }, source: "LINE" }
  );

  const userName =
    tokenRecord.user.name_th || tokenRecord.user.name_en || tokenRecord.user.email;

  await replyLineMessage(replyToken, [
    {
      type: "text",
      text: `เชื่อมต่อบัญชีสำเร็จแล้วครับ (${userName})\nสามารถกด 'งานของฉัน' หรือพิมพ์ 'รหัสโปรเจกต์ รายละเอียดปัญหา' เพื่อแจ้งปัญหาได้ทันที`,
    },
  ]);
}

async function handleMyTasks(ctx: SessionContext, replyToken?: string) {
  const tasks = await prisma.task.findMany({
    where: assignedToUserWhere(ctx.id),
    include: {
      project: {
        select: { project_code: true, project_name: true },
      },
    },
    orderBy: [{ due_date: "asc" }, { created_at: "desc" }],
  });

  const activeTasks = tasks.filter((t) => {
    const ids = (t.assignee_id || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    return (
      ids.includes(ctx.id) &&
      !isDoneStatus(t.status) &&
      !isCancelStatus(t.status)
    );
  });

  await replyLineMessage(replyToken, [buildMyTasksCarousel(activeTasks)]);
}

async function handleStartIssue(
  ctx: SessionContext,
  lineAccountId: string,
  replyToken?: string
) {
  const visible = await getReportableProjects();
  if (visible.length === 0) {
    await replyLineMessage(replyToken, [
      {
        type: "text",
        text: "ยังไม่มีโปรเจกต์ที่แจ้งปัญหาได้ครับ",
      },
    ]);
    return;
  }
  const suggested = await getSuggestedIssueProjects(ctx, visible);
  // จำไว้ว่ากำลังรอให้พิมพ์ค้นหาโปรเจกต์ (กด 'ยกเลิก' ได้)
  await setPending(lineAccountId, ISSUE_SEARCH_PENDING);
  await replyLineMessage(replyToken, [buildProjectQuickReply(suggested)]);
}

async function handleLineEvent(event: LineWebhookEvent) {
  const lineUserId = event.source?.userId;
  if (!lineUserId) return;
  if (event.source?.type && event.source.type !== "user") {
    return;
  }

  // เพดานข้อความ/ปุ่มต่อบัญชี LINE — เกินแล้วเตือนครั้งเดียวต่อช่วง ที่เหลือเงียบ (ไม่เปลือง push/reply)
  if (event.type === "message" || event.type === "postback") {
    const rl = await checkRateLimit("line_webhook", lineUserId);
    if (!rl.ok) {
      if (rl.first_block) {
        await replyLineMessage(event.replyToken, [{ type: "text", text: "ส่งถี่เกินไป กรุณารอสักครู่แล้วลองใหม่ครับ" }]);
      }
      return;
    }
  }

  // ปุ่ม/ข้อความ "ติดต่อผู้ดูแลระบบ" ใช้ได้เสมอ (แม้ยังไม่เชื่อม หรือถูกระงับ)
  const isContactButton =
    (event.type === "postback" && parsePostbackData(event.postback?.data || "").action === "contact_admin") ||
    (event.type === "message" && event.message?.type === "text" && (event.message.text || "").trim() === "ติดต่อผู้ดูแลระบบ");
  if (isContactButton) {
    const known = await prisma.lineAccount.findUnique({ where: { line_user_id: lineUserId }, select: { user_id: true } });
    const profile = await getLineUserProfile(lineUserId);
    const started = await startAdminContact(lineUserId, profile.displayName || null, known?.user_id ?? null);
    await replyLineMessage(event.replyToken, [started.ok ? buildContactAdminReply() : buildContactLimitReply()]);
    return;
  }

  // กำลังรอข้อความถึงผู้ดูแลระบบ → ส่งต่อเข้า LINE ของแอดมิน
  if (event.type === "message" && event.message?.type === "text") {
    const pendingContact = await pendingAdminContact(lineUserId);
    if (pendingContact) {
      const typed = (event.message.text || "").trim();
      if (["ยกเลิก", "cancel"].includes(typed.toLowerCase())) {
        await cancelAdminContact(lineUserId);
        await replyLineMessage(event.replyToken, [{ type: "text", text: "ยกเลิกการติดต่อผู้ดูแลระบบแล้วครับ" }]);
        return;
      }
      if (typed) {
        const result = await forwardAdminContact(pendingContact.id, typed);
        await replyLineMessage(event.replyToken, [buildContactResultReply(result)]);
        return;
      }
    }
  }

  // เพิ่มเพื่อน: ไม่ส่งข้อความ (ใช้ Greeting message ของ LINE OA Manager) — แค่ตั้งเมนูให้ตรงสถานะ
  if (event.type === "follow") {
    const row = await prisma.lineAccount.findUnique({
      where: { line_user_id: lineUserId },
      select: { suspended_at: true, user: { select: { id: true, role_system: true } } },
    });
    if (row && !row.suspended_at && row.user && isActiveAccount(row.user.id, row.user.role_system)) {
      await linkMainRichMenu(lineUserId);
    } else {
      await unlinkRichMenu(lineUserId);
    }
    return;
  }

  // Handle LINK-XXXXXX before checking existing binding
  if (event.type === "message" && event.message?.type === "text") {
    const rawText = event.message.text || "";
    const linkCode = parseLinkCode(rawText);
    if (linkCode) {
      await handleLinkCode(lineUserId, linkCode, event.replyToken);
      return;
    }
  }

  const lineAccount = await prisma.lineAccount.findUnique({
    where: { line_user_id: lineUserId },
    include: { user: true },
  });

  // ถูกแอดมินระงับสิทธิ์ → บล็อกทุกคำสั่ง ให้ติดต่อผู้ดูแลระบบได้อย่างเดียว
  if (lineAccount?.suspended_at) {
    await unlinkRichMenu(lineUserId);
    await replyLineMessage(event.replyToken, [buildSuspendedReply()]);
    return;
  }

  // ยังไม่เคยเชื่อม หรือยกเลิกการเชื่อมไปแล้ว → การ์ดปุ่มเชื่อมต่อ / ติดต่อผู้ดูแลระบบ
  // (สั่งคืนเมนู 2 ปุ่มซ้ำ เผื่อหน้าจอยังค้างเมนู 6 ปุ่ม)
  if (!lineAccount?.user) {
    await unlinkRichMenu(lineUserId);
    await replyLineMessage(event.replyToken, [buildNotLinkedReply()]);
    return;
  }

  const user = lineAccount.user;

  // บัญชีรออนุมัติ / ถูกลดสิทธิ์ → ใช้คำสั่งใด ๆ ไม่ได้ (ติดต่อผู้ดูแลระบบได้อย่างเดียว ซึ่งจัดการไปแล้วด้านบน)
  if (!isActiveAccount(user.id, user.role_system)) {
    await clearPending(lineAccount);
    await unlinkRichMenu(lineUserId);
    await replyLineMessage(event.replyToken, [NOT_ACTIVE_REPLY]);
    return;
  }

  const ctx = buildLineSessionContext(user);

  if (event.type === "postback" && event.postback?.data) {
    const params = parsePostbackData(event.postback.data);
    const action = params.action;
    // ปุ่มอื่นที่ไม่ใช่ขั้นตอนแจ้งปัญหา → ยกเลิกการแจ้งปัญหาที่ค้าง (กันข้อความถัดไปกลายเป็นปัญหาโดยไม่ตั้งใจ)
    if (!ISSUE_FLOW_POSTBACKS.has(action || "")) await clearPending(lineAccount);

    if (action === "my_tasks") {
      await handleMyTasks(ctx, event.replyToken);
      return;
    }

    if (action === "start_issue") {
      await handleStartIssue(ctx, lineAccount.id, event.replyToken);
      return;
    }

    if (action === "pick_issue_project" && params.projectId) {
      const visibleProjects = await getReportableProjects();
      const picked = visibleProjects.find((p) => p.id === params.projectId);
      if (!picked) {
        await replyLineMessage(event.replyToken, [
          {
            type: "text",
            text: "ไม่พบโปรเจกต์หรือคุณไม่มีสิทธิ์เข้าถึงโปรเจกต์นี้ครับ",
          },
        ]);
        return;
      }

      await replyProjectPicked(lineAccount.id, picked, event.replyToken);
      return;
    }

    if (action === "task_status" && params.taskId && params.status) {
      // ปุ่มในการ์ดถูกสร้างตามสถานะตอนส่งการ์ด — งานที่ปิดไปแล้ว (Done/Cancel) ไม่เปิดกลับจากปุ่มการ์ดเก่า
      const current = await prisma.task.findUnique({ where: { id: params.taskId }, select: { status: true } });
      if (current && (isDoneStatus(current.status) || isCancelStatus(current.status))) {
        await replyLineMessage(event.replyToken, [
          { type: "text", text: `งานนี้ปิดไปแล้ว (${current.status}) ไม่ได้เปลี่ยนสถานะ กด 'งานของฉัน' เพื่อดูรายการล่าสุดครับ` },
        ]);
        return;
      }
      const result = await updateTaskStatusCore({
        ctx,
        taskId: params.taskId,
        newStatus: params.status,
        source: "LINE",
      });

      if (!result.ok) {
        await replyLineMessage(event.replyToken, [
          {
            type: "text",
            text: `อัปเดตสถานะไม่สำเร็จ: ${lineErrorText(result)}`,
          },
        ]);
        return;
      }

      const progressInfo =
        result.projectProgress !== null
          ? `\nความคืบหน้าโปรเจกต์ ${result.projectCode || result.projectName}: ${result.projectProgress}% (${result.projectStatus || "-"})`
          : "";

      await replyLineMessage(event.replyToken, [
        {
          type: "text",
          text: `อัปเดตงาน "${result.taskName}" เป็น ${result.newStatus} (${result.newPercent}%) เรียบร้อยแล้ว${progressInfo}`,
        },
      ]);
      return;
    }

    if (action === "issue_status" && params.issueId && params.status) {
      const result = await updateProjectIssueStatus({
        ctx,
        issueIdOrCode: params.issueId,
        newStatus: params.status,
        source: "LINE",
      });

      if (!result.ok) {
        await replyLineMessage(event.replyToken, [
          {
            type: "text",
            text: `อัปเดตปัญหาไม่สำเร็จ: ${lineErrorText(result)}`,
          },
        ]);
        return;
      }

      await replyLineMessage(event.replyToken, [
        {
          type: "text",
          text: `อัปเดต ${result.issue.issue_code} (${result.issue.project_code}) เป็น ${result.issue.status} แล้วครับ`,
        },
      ]);
      return;
    }
  }

  // ข้อความที่ไม่ใช่ตัวอักษร — เดิมเงียบ ผู้ใช้เข้าใจว่าระบบรับรูป/เสียงแล้ว
  //  - รูป / วิดีโอ / คลิปเสียง / ไฟล์: แจ้งทุกครั้งว่ายังไม่รองรับการเก็บ (ไม่ได้บันทึก)
  //  - สติกเกอร์ / ตำแหน่ง ฯลฯ: แจ้งเฉพาะตอนกำลังแจ้งปัญหา (นอกนั้นเงียบ กันตอบรบกวน)
  if (event.type === "message" && event.message?.type && event.message.type !== "text") {
    const inIssueFlow = Boolean(
      lineAccount.pending_project_id && lineAccount.pending_expires_at && lineAccount.pending_expires_at > new Date()
    );
    const isMedia = MEDIA_MESSAGE_TYPES.has(event.message.type);
    if (isMedia || inIssueFlow) {
      await replyLineMessage(event.replyToken, [
        {
          type: "text",
          text: isMedia
            ? `ระบบยังไม่รองรับการเก็บ${MEDIA_LABEL[event.message.type] || "ไฟล์"} ไฟล์นี้จึงไม่ได้ถูกบันทึกครับ\n` +
              (inIssueFlow
                ? "กรุณาพิมพ์รายละเอียดปัญหาเป็นข้อความ (กดไมค์บนคีย์บอร์ดเพื่อพูดเป็นตัวอักษรได้) หรือกด 'ยกเลิก'"
                : "ถ้าต้องการแจ้งปัญหา กด 'แจ้งปัญหา' แล้วพิมพ์รายละเอียดเป็นข้อความครับ")
            : "ตอนนี้รับรายละเอียดปัญหาเป็นข้อความเท่านั้น พิมพ์หรือกดไมค์บนคีย์บอร์ดเพื่อพูดเป็นตัวอักษรได้ครับ (หรือกด 'ยกเลิก')",
        },
      ]);
    }
    return;
  }

  if (event.type === "message" && event.message?.type === "text") {
    const text = (event.message.text || "").trim();
    const lower = text.toLowerCase();

    if (["ยกเลิก", "cancel", "ออก", "หยุด"].includes(lower)) {
      const hadPending = Boolean(lineAccount.pending_project_id);
      if (hadPending) {
        await prisma.lineAccount.update({
          where: { id: lineAccount.id },
          data: {
            pending_project_id: null,
            pending_expires_at: null,
          },
        });
      }
      await replyLineMessage(event.replyToken, [
        {
          type: "text",
          text: hadPending
            ? "ยกเลิกการแจ้งปัญหาแล้วครับ"
            : "ไม่มีรายการที่ค้างอยู่ครับ เลือกคำสั่งด้านล่างได้เลย",
        },
      ]);
      return;
    }

    if (["งานของฉัน", "my tasks", "tasks", "task"].includes(lower)) {
      if (lineAccount.pending_project_id) {
        await prisma.lineAccount.update({
          where: { id: lineAccount.id },
          data: { pending_project_id: null, pending_expires_at: null },
        });
      }
      await handleMyTasks(ctx, event.replyToken);
      return;
    }

    if (["สรุปปัญหา", "summary", "สรุป"].includes(lower)) {
      await clearPending(lineAccount);
      await replyLineMessage(event.replyToken, [
        { type: "text", text: await digestTextForUser(ctx.id) },
      ]);
      return;
    }

    if (["ปัญหาของฉัน", "my issues"].includes(lower)) {
      await clearPending(lineAccount);
      await replyLineMessage(event.replyToken, [
        { type: "text", text: await myIssuesText(ctx.id) },
      ]);
      return;
    }

    // คำสั่งเพิ่มเติม: โปรเจกต์ <รหัส>, ISS-..., งานวันนี้/เลยกำหนด, แผนวันนี้/พรุ่งนี้, ยกเลิก ISS-..., อัปเดต <รหัส> 50%
    const command = parseLineCommand(text);
    if (command) {
      await clearPending(lineAccount);
      let reply: string;
      if (command.kind === "project") reply = await projectSummaryText(ctx, command.code);
      else if (command.kind === "issue") reply = await issueDetailText(ctx, command.code);
      else if (command.kind === "cancelIssue") reply = await cancelIssueText(ctx, command.code);
      else if (command.kind === "tasks") reply = await myTasksText(ctx, command.when);
      else if (command.kind === "plans") reply = await plansText(ctx, command.offset);
      else reply = await progressText(ctx, command.code, command.index, command.percent);
      await replyLineMessage(event.replyToken, [{ type: "text", text: reply }]);
      return;
    }

    if (["แจ้งปัญหา", "report", "issue", "report issue"].includes(lower)) {
      await handleStartIssue(ctx, lineAccount.id, event.replyToken);
      return;
    }

    if (["ช่วยเหลือ", "help", "เมนู", "menu"].includes(lower)) {
      if (lineAccount.pending_project_id) {
        await prisma.lineAccount.update({
          where: { id: lineAccount.id },
          data: { pending_project_id: null, pending_expires_at: null },
        });
      }
      await replyLineMessage(event.replyToken, [buildHelpImageReply()]);
      return;
    }

    // Check 1: Single-line / voice input starting with a valid visible Project Code
    const visibleProjects = await getReportableProjects();
    const parsed = parseProjectIssueInput(text);
    if (parsed) {
      const matchedProject = visibleProjects.find(
        (p) => projectCodeKey(p.project_code) === projectCodeKey(parsed.candidateCode)
      );
      if (matchedProject) {
        const created = await createProjectIssue({
          ctx,
          projectIdOrCode: matchedProject.id,
          description: parsed.description,
          source: "LINE",
          lineMessageId: event.message.id,
          reporterLineId: event.source?.userId ?? null,
        });

        await prisma.lineAccount.update({
          where: { id: lineAccount.id },
          data: {
            pending_project_id: null,
            pending_expires_at: null,
          },
        });

        if (created.ok) {
          await replyLineMessage(event.replyToken, [
            buildIssueCreatedReply(created.issue),
          ]);
        } else {
          await replyLineMessage(event.replyToken, [
            { type: "text", text: `บันทึกปัญหาไม่สำเร็จ: ${lineErrorText(created)}` },
          ]);
        }
        return;
      }
    }

    const pendingActive =
      Boolean(lineAccount.pending_project_id) &&
      Boolean(lineAccount.pending_expires_at && lineAccount.pending_expires_at > new Date());
    const isSearching =
      pendingActive && lineAccount.pending_project_id === ISSUE_SEARCH_PENDING;

    // พิมพ์/พูดรหัสโปรเจกต์เพียว ๆ (เช่น "26M001") นอก flow แจ้งปัญหา → สรุปโปรเจกต์
    // (ระหว่างกด 'แจ้งปัญหา' แล้วค้นหา หรือรอรายละเอียด ใช้ flow แจ้งปัญหาเหมือนเดิม)
    if (!pendingActive) {
      const spokenBare = matchSpokenProjectCode(visibleProjects, text);
      const bareCode =
        spokenBare && !spokenBare.description
          ? spokenBare.project.project_code
          : looksLikeProjectCode(text)
            ? text.trim()
            : null;
      if (bareCode) {
        const reply = (await projectExists(bareCode))
          ? { type: "text" as const, text: await projectSummaryText(ctx, bareCode) }
          : buildProjectNotFoundReply(bareCode, similarProjectCodes(visibleProjects, bareCode));
        await replyLineMessage(event.replyToken, [reply]);
        return;
      }
    }

    // รหัสที่พูดผ่านไมค์ เช่น "สองหกเอ็ม 004 มอเตอร์ดัง" → 26M004 + รายละเอียด
    if (!pendingActive || isSearching) {
      const spoken = matchSpokenProjectCode(visibleProjects, text);
      if (spoken && spoken.description) {
        const created = await createProjectIssue({
          ctx,
          projectIdOrCode: spoken.project.id,
          description: spoken.description,
          source: "LINE",
          lineMessageId: event.message.id,
          reporterLineId: event.source?.userId ?? null,
        });
        await prisma.lineAccount.update({
          where: { id: lineAccount.id },
          data: { pending_project_id: null, pending_expires_at: null },
        });
        await replyLineMessage(event.replyToken, [
          created.ok
            ? buildIssueCreatedReply(created.issue)
            : { type: "text", text: `บันทึกปัญหาไม่สำเร็จ: ${lineErrorText(created)}` },
        ]);
        return;
      }
      if (spoken) {
        await replyProjectPicked(lineAccount.id, spoken.project, event.replyToken);
        return;
      }
    }

    // รหัสที่ไม่มีในระบบ (เช่น "26LA006 เทสระบบ") → บอกว่าไม่พบ + เสนอรหัสใกล้เคียง แทนข้อความช่วยเหลือยาว ๆ
    if (!pendingActive || isSearching) {
      const typedCode = parsed?.candidateCode ?? (looksLikeProjectCode(text) ? text.trim() : null);
      if (typedCode && looksLikeProjectCode(typedCode)) {
        await setPending(lineAccount.id, ISSUE_SEARCH_PENDING);
        await replyLineMessage(event.replyToken, [
          buildCodeNotFoundReply(typedCode, similarProjectCodes(visibleProjects, typedCode)),
        ]);
        return;
      }
    }

    // พิมพ์รหัสโปรเจกต์อย่างเดียว (เช่น "26LA004") → เลือกโปรเจกต์นั้นเลย
    // ยกเว้นตอนเลือกโปรเจกต์แล้วและกำลังรอรายละเอียด (ข้อความนี้คือรายละเอียดปัญหา)
    const exactCode = visibleProjects.find((p) => projectCodeKey(p.project_code) === projectCodeKey(text));
    if (exactCode && (!pendingActive || isSearching)) {
      await replyProjectPicked(lineAccount.id, exactCode, event.replyToken);
      return;
    }

    // กำลังค้นหาโปรเจกต์: ใช้ข้อความเป็นคำค้น
    if (isSearching) {
      const matches = searchIssueProjects(visibleProjects, text);
      // "asrs เทสระบบ": project words + issue details in one message
      const split = matches.length === 0 ? splitProjectAndDetails(visibleProjects, text) : null;
      if (split) {
        const created = await createProjectIssue({
          ctx,
          projectIdOrCode: split.project.id,
          description: split.description,
          source: "LINE",
          lineMessageId: event.message.id,
          reporterLineId: event.source?.userId ?? null,
        });
        await prisma.lineAccount.update({
          where: { id: lineAccount.id },
          data: { pending_project_id: null, pending_expires_at: null },
        });
        await replyLineMessage(event.replyToken, [
          created.ok
            ? buildIssueCreatedReply(created.issue)
            : { type: "text", text: `บันทึกปัญหาไม่สำเร็จ: ${lineErrorText(created)}` },
        ]);
        return;
      }
      if (matches.length === 1) {
        await replyProjectPicked(lineAccount.id, matches[0], event.replyToken);
        return;
      }
      await setPending(lineAccount.id, ISSUE_SEARCH_PENDING); // ต่ออายุการค้นหา
      await replyLineMessage(event.replyToken, [buildProjectSearchResults(text, matches)]);
      return;
    }

    // Check 2: User previously picked a project via Quick Reply/Postback
    if (
      lineAccount.pending_project_id &&
      lineAccount.pending_project_id !== ISSUE_SEARCH_PENDING &&
      lineAccount.pending_expires_at &&
      lineAccount.pending_expires_at > new Date()
    ) {
      const created = await createProjectIssue({
        ctx,
        projectIdOrCode: lineAccount.pending_project_id,
        description: text,
        source: "LINE",
        lineMessageId: event.message.id,
          reporterLineId: event.source?.userId ?? null,
      });

      await prisma.lineAccount.update({
        where: { id: lineAccount.id },
        data: {
          pending_project_id: null,
          pending_expires_at: null,
        },
      });

      if (created.ok) {
        await replyLineMessage(event.replyToken, [
          buildIssueCreatedReply(created.issue),
        ]);
      } else {
        await replyLineMessage(event.replyToken, [
          { type: "text", text: `บันทึกปัญหาไม่สำเร็จ: ${lineErrorText(created)}` },
        ]);
      }
      return;
    }

    // Fallback: Show help & project Quick Reply buttons
    await replyLineMessage(event.replyToken, [buildHelpReply()]);
  }
}

export async function POST(req: NextRequest) {
  const channelSecret = process.env.LINE_CHANNEL_SECRET;
  if (!channelSecret) {
    return NextResponse.json(
      { status: "error", message: "LINE_CHANNEL_SECRET is not configured" },
      { status: 503 }
    );
  }

  const rawBody = await req.text();
  if (rawBody.length > 100_000) {
    return NextResponse.json(
      { status: "error", message: "Payload too large" },
      { status: 413 }
    );
  }
  const signature = req.headers.get("x-line-signature");

  if (!verifyLineSignature(rawBody, signature, channelSecret)) {
    return NextResponse.json(
      { status: "error", message: "Invalid signature" },
      { status: 401 }
    );
  }

  try {
    const payload = JSON.parse(rawBody) as { events?: LineWebhookEvent[] };
    const events = Array.isArray(payload.events) ? payload.events : [];

    // ประมวลผลทีละ event แยกกัน: event หนึ่งล้มต้องไม่ทำให้ event ที่เหลือหาย
    // และตอบ 200 เสมอเมื่อ signature ถูกต้อง (กัน LINE ส่งซ้ำทั้งชุด)
    for (const event of events) {
      try {
        await handleLineEvent(event);
      } catch (error) {
        console.error("LINE webhook event failed:", event.type, error);
      }
    }

    return NextResponse.json({ status: "ok" });
  } catch (error) {
    console.error("POST /api/webhooks/line error:", error);
    return NextResponse.json(
      { status: "error", message: "Invalid webhook payload" },
      { status: 400 }
    );
  }
}
