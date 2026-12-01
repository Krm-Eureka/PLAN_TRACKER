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
import { filterProjectsByDepartment, type SessionContext } from "@/lib/permissions";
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
  buildDefaultQuickReply,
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
  type IssueProjectOption,
  buildMyTasksCarousel,
  buildIssueCreatedReply,
  replyLineMessage,
  getLineUserProfile,
  type LineWebhookEvent,
} from "@/lib/line";

const PENDING_PROJECT_TTL_MS = 10 * 60 * 1000;

async function getVisibleIssueProjects(ctx: SessionContext) {
  const allProjects = await prisma.project.findMany({
    select: {
      id: true,
      project_code: true,
      project_name: true,
      client_name: true,
      manager_id: true,
      department: true,
      status: true,
    },
    orderBy: { updated_at: "desc" },
  });

  const visible = await filterProjectsByDepartment(
    ctx,
    allProjects as unknown as Record<string, unknown>[]
  );

  // Include both active and Done projects (warranty/service repairs), excluding Cancelled & NONE
  return visible
    .filter((p) => {
      const code = String(p.project_code || "").trim();
      const s = String(p.status || "");
      return code !== "" && code.toUpperCase() !== "NONE" && !isCancelStatus(s);
    })
    .sort((a, b) => {
      const aDone = isDoneStatus(String(a.status || "")) ? 1 : 0;
      const bDone = isDoneStatus(String(b.status || "")) ? 1 : 0;
      return aDone - bDone;
    })
    .map((p) => ({
      id: String(p.id),
      project_code: String(p.project_code || ""),
      project_name: String(p.project_name || ""),
      client_name: p.client_name ? String(p.client_name) : null,
      manager_id: p.manager_id ? String(p.manager_id) : "",
      isDone: isDoneStatus(String(p.status || "")),
    }));
}

type VisibleIssueProject = Awaited<ReturnType<typeof getVisibleIssueProjects>>[number];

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
      where: { assignee_id: { contains: ctx.id } },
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

  const profile = await getLineUserProfile(lineUserId);

  await prisma.$transaction([
    // Ensure line_user_id is detached from any previous user if re-binding
    prisma.lineAccount.deleteMany({
      where: {
        OR: [{ line_user_id: lineUserId }, { user_id: tokenRecord.user_id }],
      },
    }),
    prisma.lineAccount.create({
      data: {
        id: uuidv7(),
        user_id: tokenRecord.user_id,
        line_user_id: lineUserId,
        display_name: profile.displayName || null,
        linked_at: new Date(),
      },
    }),
    prisma.lineLinkToken.update({
      where: { id: tokenRecord.id },
      data: { used_at: new Date() },
    }),
  ]);

  await linkMainRichMenu(lineUserId);

  const userName =
    tokenRecord.user.name_th || tokenRecord.user.name_en || tokenRecord.user.email;

  await replyLineMessage(replyToken, [
    {
      type: "text",
      text: `เชื่อมต่อบัญชีสำเร็จแล้วครับ (${userName})\nสามารถกด 'งานของฉัน' หรือพิมพ์ 'รหัสโปรเจกต์ รายละเอียดปัญหา' เพื่อแจ้งปัญหาได้ทันที`,
      quickReply: buildDefaultQuickReply(),
    },
  ]);
}

async function handleMyTasks(ctx: SessionContext, replyToken?: string) {
  const tasks = await prisma.task.findMany({
    where: {
      assignee_id: { contains: ctx.id },
    },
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
  const visible = await getVisibleIssueProjects(ctx);
  if (visible.length === 0) {
    await replyLineMessage(replyToken, [
      {
        type: "text",
        text: "ไม่พบโปรเจกต์ในขอบเขตสิทธิ์ของคุณครับ",
        quickReply: buildDefaultQuickReply(),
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

  if (event.type === "follow") {
    const row = await prisma.lineAccount.findUnique({ where: { line_user_id: lineUserId }, select: { suspended_at: true } });
    if (row && !row.suspended_at) {
      await linkMainRichMenu(lineUserId);
      await replyLineMessage(event.replyToken, [
        { type: "text", text: "ยินดีต้อนรับกลับครับ! กดเมนูด้านล่างเพื่อแจ้งปัญหาหรือดูงานของคุณ", quickReply: buildDefaultQuickReply() },
      ]);
    } else {
      await unlinkRichMenu(lineUserId);
      await replyLineMessage(event.replyToken, [row ? buildSuspendedReply() : buildNotLinkedReply()]);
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
  const ctx = buildLineSessionContext(user);

  if (event.type === "postback" && event.postback?.data) {
    const params = parsePostbackData(event.postback.data);
    const action = params.action;

    if (action === "my_tasks") {
      await handleMyTasks(ctx, event.replyToken);
      return;
    }

    if (action === "start_issue") {
      await handleStartIssue(ctx, lineAccount.id, event.replyToken);
      return;
    }

    if (action === "pick_issue_project" && params.projectId) {
      const visibleProjects = await getVisibleIssueProjects(ctx);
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
      const result = await updateTaskStatusCore({
        ctx,
        taskId: params.taskId,
        newStatus: params.status,
      });

      if (!result.ok) {
        await replyLineMessage(event.replyToken, [
          {
            type: "text",
            text: `ไม่สามารถอัปเดตสถานะได้: ${result.message}`,
            quickReply: buildDefaultQuickReply(),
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
          quickReply: buildDefaultQuickReply(),
        },
      ]);
      return;
    }

    if (action === "issue_status" && params.issueId && params.status) {
      const result = await updateProjectIssueStatus({
        ctx,
        issueIdOrCode: params.issueId,
        newStatus: params.status,
      });

      if (!result.ok) {
        await replyLineMessage(event.replyToken, [
          {
            type: "text",
            text: `ไม่สามารถอัปเดตปัญหาได้: ${result.message}`,
            quickReply: buildDefaultQuickReply(),
          },
        ]);
        return;
      }

      await replyLineMessage(event.replyToken, [
        {
          type: "text",
          text: `อัปเดต ${result.issue.issue_code} (${result.issue.project_code}) เป็น ${result.issue.status} แล้วครับ`,
          quickReply: buildDefaultQuickReply(),
        },
      ]);
      return;
    }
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
      const projects = await getSuggestedIssueProjects(ctx, await getVisibleIssueProjects(ctx));
      await replyLineMessage(event.replyToken, [
        {
          type: "text",
          text: hadPending
            ? "ยกเลิกการแจ้งปัญหาแล้วครับ"
            : "ไม่มีรายการที่ค้างอยู่ครับ เลือกคำสั่งด้านล่างได้เลย",
          quickReply: buildDefaultQuickReply(projects),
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
      await replyLineMessage(event.replyToken, [
        { type: "text", text: await digestTextForUser(ctx.id), quickReply: buildDefaultQuickReply() },
      ]);
      return;
    }

    if (["ปัญหาของฉัน", "my issues"].includes(lower)) {
      await replyLineMessage(event.replyToken, [
        { type: "text", text: await myIssuesText(ctx.id), quickReply: buildDefaultQuickReply() },
      ]);
      return;
    }

    // คำสั่งเพิ่มเติม: โปรเจกต์ <รหัส>, ISS-..., งานวันนี้/เลยกำหนด, แผนวันนี้/พรุ่งนี้, ยกเลิก ISS-..., อัปเดต <รหัส> 50%
    const command = parseLineCommand(text);
    if (command) {
      let reply: string;
      if (command.kind === "project") reply = await projectSummaryText(ctx, command.code);
      else if (command.kind === "issue") reply = await issueDetailText(ctx, command.code);
      else if (command.kind === "cancelIssue") reply = await cancelIssueText(ctx, command.code);
      else if (command.kind === "tasks") reply = await myTasksText(ctx, command.when);
      else if (command.kind === "plans") reply = await plansText(ctx, command.offset);
      else reply = await progressText(ctx, command.code, command.index, command.percent);
      await replyLineMessage(event.replyToken, [{ type: "text", text: reply, quickReply: buildDefaultQuickReply() }]);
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
      const projects = await getSuggestedIssueProjects(ctx, await getVisibleIssueProjects(ctx));
      await replyLineMessage(event.replyToken, [buildHelpImageReply(projects)]);
      return;
    }

    // Check 1: Single-line / voice input starting with a valid visible Project Code
    const visibleProjects = await getVisibleIssueProjects(ctx);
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
            { type: "text", text: `บันทึกปัญหาไม่สำเร็จ: ${created.message}` },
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
          ? { type: "text" as const, text: await projectSummaryText(ctx, bareCode), quickReply: buildDefaultQuickReply() }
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
            : { type: "text", text: `บันทึกปัญหาไม่สำเร็จ: ${created.message}` },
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
            : { type: "text", text: `บันทึกปัญหาไม่สำเร็จ: ${created.message}` },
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
          { type: "text", text: `บันทึกปัญหาไม่สำเร็จ: ${created.message}` },
        ]);
      }
      return;
    }

    // Fallback: Show help & project Quick Reply buttons
    const suggested = await getSuggestedIssueProjects(ctx, visibleProjects);
    await replyLineMessage(event.replyToken, [buildHelpReply(suggested)]);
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

    for (const event of events) {
      await handleLineEvent(event);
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
