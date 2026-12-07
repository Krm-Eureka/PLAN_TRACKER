import { v7 as uuidv7 } from "uuid";
import { prisma } from "@/lib/prisma";
import { projectDepartmentCodes, projectManagerIds } from "@/lib/permissions";
import { resolveDepartmentCodes } from "@/lib/projectAccessCore";
import { buildDigest, digestHasContent, renderDigestEmail, renderDigestLineText, thaiDay, type DigestIssue } from "@/lib/issueDigest";
import { digestScope, digestTestEmails, digestTestOnly, headsOfProject, notifiableUsers, projectsForRecipient, type RecipientProject, type RecipientUser } from "@/lib/issueRecipients";
import { sendSystemMail } from "@/lib/systemMail";
import { pushLineMessage } from "@/lib/line";
import { canSpendQuota, getLineQuota } from "@/lib/lineQuota";
import { getQuota } from "@/lib/limitService";
import { notifyFlags } from "@/lib/notifyFlags";

function appUrl(): string {
  return (process.env.NEXTAUTH_URL || "https://plan-tracker-two.vercel.app").replace(/\/$/, "");
}

async function loadPeople() {
  const [users, roles, departments, projects] = await Promise.all([
    prisma.user.findMany({
      select: {
        id: true,
        email: true,
        name_th: true,
        name_en: true,
        department_id: true,
        role_system: true,
        digest_email: true,
        digest_line: true,
        line_account: { select: { line_user_id: true, suspended_at: true } },
      },
    }),
    prisma.role.findMany(),
    prisma.department.findMany({ select: { id: true, department_id: true, name: true } }),
    prisma.project.findMany({
      select: {
        id: true,
        manager_id: true,
        department: true,
        managers: { select: { user_id: true } },
        departments: { select: { department_id: true } },
      },
    }),
  ]);
  const roleOf = (name: string | null) =>
    roles.find((r) => r.role_name.toLowerCase() === String(name || "").toLowerCase());
  // ส่งสรุป/แจ้งเตือนเฉพาะบัญชีที่ใช้งานได้ และไม่ส่ง LINE ให้คนที่ถูกระงับ LINE
  const recipients: (RecipientUser & (typeof users)[number])[] = notifiableUsers(users).map((u) => {
    const r = roleOf(u.role_system);
    return {
      ...u,
      deptCode: (resolveDepartmentCodes(u.department_id || "", departments).codes[0] || u.department_id || "").toLowerCase(),
      viewScope: String(r?.view_scope || "NONE").toUpperCase(),
      projectEditScope: String(r?.project_edit_scope || "NONE").toUpperCase(),
      roleName: u.role_system,
    };
  });
  // แผนกของโปรเจกต์: ตาราง ProjectDepartment / ค่าเดิม; ถ้ายังไม่มีแผนกใช้แผนกของผู้รับผิดชอบหลัก
  // (กติกาเดียวกับการเห็นโปรเจกต์บนเว็บ — computeProjectAccess)
  const deptOfUser = new Map(
    users.map((u) => [u.id, (resolveDepartmentCodes(u.department_id || "", departments).codes[0] || u.department_id || "").toLowerCase()])
  );
  const recipientProjects: RecipientProject[] = projects.map((p) => {
    const managerIds = projectManagerIds(p);
    const own = projectDepartmentCodes(p, departments);
    const deptCodes = own.length
      ? own
      : [...new Set(managerIds.map((m) => deptOfUser.get(m) || "").filter(Boolean))];
    return { id: p.id, managerIds, deptCodes };
  });
  return { recipients, recipientProjects };
}

/**
 * สรุปปัญหารายวัน (เรียกจาก cron 19:00 น.)
 * - อีเมล: ถึงทุกคนที่เปิดรับและมีเนื้อหา
 * - LINE: วันละ 1 ข้อความต่อคน เฉพาะคนที่เชื่อม LINE และเปิดรับ และเมื่อโควต้าพอ (เหลือสำรอง 20% ไว้เรื่องด่วน)
 * - DigestLog กันส่งซ้ำ (cron ถูกเรียกซ้ำในวันเดียวกันได้อย่างปลอดภัย)
 * dryRun = true → คำนวณอย่างเดียว ไม่ส่งและไม่บันทึก
 */
export async function runDailyIssueDigest(opts: { now?: Date; dryRun?: boolean } = {}) {
  const now = opts.now || new Date();
  const day = thaiDay(now);
  const since = new Date(now.getTime() - 36 * 3600 * 1000);

  const rows = await prisma.projectIssue.findMany({
    where: {
      OR: [{ status: { in: ["Open", "In Progress"] } }, { created_at: { gte: since } }, { resolved_at: { gte: since } }],
    },
    include: { project: { select: { project_code: true, project_name: true } } },
  });
  const issues: DigestIssue[] = rows.map((r) => ({
    id: r.id,
    issue_code: r.issue_code,
    project_id: r.project_id,
    project_code: r.project.project_code,
    project_name: r.project.project_name,
    reporter_name: r.reporter_name,
    description: r.description,
    status: r.status,
    severity: r.severity,
    created_at: r.created_at,
    acknowledged_at: r.acknowledged_at,
    resolved_at: r.resolved_at,
    resolution_note: r.resolution_note,
  }));

  const { recipients, recipientProjects } = await loadPeople();
  const already = await prisma.digestLog.findMany({ where: { digest_day: day }, select: { user_id: true, channel: true } });
  const done = new Set(already.map((l) => `${l.user_id}|${l.channel}`));

  type Plan = { userId: string; email: string; name: string; lineTo: string | null; digest: ReturnType<typeof buildDigest> };
  const plans: Plan[] = [];
  const testEmails = digestTestEmails();
  const testOnly = digestTestOnly();
  for (const u of recipients) {
    if (!u.digest_email && !u.digest_line) continue;
    // department managers + test recipients only
    const scope = digestScope(u, recipientProjects, testEmails, testOnly);
    if (scope && scope.size === 0) continue;
    const mine = scope ? issues.filter((i) => scope.has(i.project_id)) : issues;
    const digest = buildDigest(mine, now);
    if (!digestHasContent(digest)) continue;
    plans.push({
      userId: u.id,
      email: u.email,
      name: u.name_th || u.name_en || u.email,
      lineTo: u.digest_line ? u.line_account?.line_user_id || null : null,
      digest,
    });
  }

  const emailOn = notifyFlags.digestEmail();
  const lineOn = notifyFlags.digestLine();
  const lineTargets = lineOn ? plans.filter((p) => p.lineTo && !done.has(`${p.userId}|line`)) : [];
  const summary = {
    day,
    recipients: plans.length,
    email_enabled: emailOn,
    line_enabled: lineOn,
    email_planned: emailOn ? plans.filter((p) => !done.has(`${p.userId}|email`)).length : 0,
    line_planned: lineTargets.length,
    email_sent: 0,
    line_sent: 0,
    line_skipped_quota: 0,
    errors: 0,
  };
  if (opts.dryRun || (!emailOn && !lineOn)) return summary;

  const quota = lineTargets.length ? await getLineQuota().catch(() => null) : null;
  const lineAllowed = canSpendQuota(quota, lineTargets.length, false, (await getQuota("line_urgent_reserve_pct")) / 100);

  for (const p of plans) {
    if (emailOn && !done.has(`${p.userId}|email`)) {
      const { subject, html } = renderDigestEmail(p.digest, appUrl(), p.name);
      const r = await sendSystemMail({ to: p.email, subject, html });
      if (r.ok) summary.email_sent++;
      else if (r.reason !== "not_configured") summary.errors++;
      await prisma.digestLog
        .create({
          data: { id: uuidv7(), digest_day: day, user_id: p.userId, channel: "email", status: r.ok ? "sent" : "skipped", detail: r.ok ? null : r.reason },
        })
        .catch(() => undefined);
    }
    if (lineOn && p.lineTo && !done.has(`${p.userId}|line`)) {
      let status = "skipped";
      let detail: string | null = "quota";
      if (lineAllowed) {
        const ok = await pushLineMessage(p.lineTo, [{ type: "text", text: renderDigestLineText(p.digest, appUrl()) }]);
        status = ok ? "sent" : "failed";
        detail = ok ? null : "push_failed";
        if (ok) summary.line_sent++;
        else summary.errors++;
      } else {
        summary.line_skipped_quota++;
      }
      await prisma.digestLog
        .create({ data: { id: uuidv7(), digest_day: day, user_id: p.userId, channel: "line", status, detail } })
        .catch(() => undefined);
    }
  }
  return summary;
}

/**
 * มีปัญหาใหม่: แจ้งในกระดิ่งเว็บถึงหัวหน้าของโปรเจกต์ (ไม่ใช้โควต้า LINE)
 * ถ้าความรุนแรง = เครื่องหยุด → push LINE ถึงหัวหน้าทันที (ใช้โควต้าสำรองได้)
 */
export async function notifyNewIssue(issue: {
  id: string;
  issue_code: string;
  project_id: string;
  project_code: string;
  description: string;
  severity: string;
  reporter_id: string | null;
  reporter_name: string;
}) {
  try {
    const { recipients, recipientProjects } = await loadPeople();
    const project = recipientProjects.find((p) => p.id === issue.project_id);
    if (!project) return;
    const heads = headsOfProject(project, recipients).filter((id) => id !== issue.reporter_id);
    if (!heads.length) return;

    const isStop = issue.severity === "stop";
    const title = isStop ? `เครื่องหยุด: ${issue.project_code}` : `ปัญหาใหม่: ${issue.project_code}`;
    const message = `${issue.issue_code} · ${issue.reporter_name}: ${issue.description.slice(0, 140)}`;
    await prisma.notification.createMany({
      data: heads.map((user_id) => ({
        id: uuidv7(),
        user_id,
        title,
        message,
        link: `/projects/${encodeURIComponent(issue.project_id)}?tab=issues`,
        type: "issue",
      })),
    });

    if (!isStop || !notifyFlags.urgentLine()) return;
    const targets = recipients.filter((u) => heads.includes(u.id) && u.line_account?.line_user_id);
    if (!targets.length) return;
    const quota = await getLineQuota().catch(() => null);
    if (!canSpendQuota(quota, targets.length, true)) return;
    for (const u of targets) {
      await pushLineMessage(u.line_account!.line_user_id, [
        {
          type: "text",
          text: `🚨 ${title}\n${message}\nดู: ${appUrl()}/projects/${encodeURIComponent(issue.project_id)}?tab=issues`,
        },
      ]);
    }
  } catch (error) {
    console.error("notifyNewIssue error:", error);
  }
}

/** สรุปปัญหาของผู้ใช้คนเดียว (ใช้ตอบคำสั่ง "สรุปปัญหา" ใน LINE — เป็นการตอบกลับ ไม่ใช้โควต้า) */
export async function digestTextForUser(userId: string, now = new Date()): Promise<string> {
  const { recipients, recipientProjects } = await loadPeople();
  const u = recipients.find((x) => x.id === userId);
  if (!u) return "ไม่พบข้อมูลผู้ใช้";
  const scope = projectsForRecipient(u, recipientProjects);
  if (scope && scope.size === 0) {
    return "คุณยังไม่ได้เป็นผู้รับผิดชอบหรือหัวหน้าของโปรเจกต์ใด\nพิมพ์ \"ปัญหาของฉัน\" เพื่อดูปัญหาที่คุณแจ้ง";
  }
  const since = new Date(now.getTime() - 36 * 3600 * 1000);
  const rows = await prisma.projectIssue.findMany({
    where: {
      ...(scope ? { project_id: { in: [...scope] } } : {}),
      OR: [{ status: { in: ["Open", "In Progress"] } }, { created_at: { gte: since } }, { resolved_at: { gte: since } }],
    },
    include: { project: { select: { project_code: true, project_name: true } } },
  });
  const digest = buildDigest(
    rows.map((r) => ({
      id: r.id,
      issue_code: r.issue_code,
      project_id: r.project_id,
      project_code: r.project.project_code,
      project_name: r.project.project_name,
      reporter_name: r.reporter_name,
      description: r.description,
      status: r.status,
      severity: r.severity,
      created_at: r.created_at,
      acknowledged_at: r.acknowledged_at,
      resolved_at: r.resolved_at,
      resolution_note: r.resolution_note,
    })),
    now
  );
  if (!digestHasContent(digest)) return "วันนี้ยังไม่มีปัญหาใหม่ และไม่มีปัญหาค้างในโปรเจกต์ที่คุณดูแล";
  return renderDigestLineText(digest, appUrl());
}

/** ปัญหาที่ผู้ใช้แจ้งเอง 10 รายการล่าสุด (ค้างก่อน) */
export async function myIssuesText(userId: string, now = new Date()): Promise<string> {
  // ภายใน 5 วันล่าสุด + ปัญหาที่ยังไม่ปิด (แม้เก่ากว่า 5 วัน)
  const since = new Date(now.getTime() - 5 * 86_400_000);
  const rows = await prisma.projectIssue.findMany({
    where: {
      reported_by_id: userId,
      OR: [{ created_at: { gte: since } }, { status: { in: ["Open", "In Progress"] } }],
    },
    include: { project: { select: { project_code: true } } },
    orderBy: { created_at: "desc" },
    take: 20,
  });
  if (!rows.length) return "ไม่มีปัญหาที่คุณแจ้งใน 5 วันล่าสุด และไม่มีปัญหาที่ยังค้าง";
  const open = (s: string) => s === "Open" || s === "In Progress";
  const sorted = [...rows].sort((a, b) => Number(open(b.status)) - Number(open(a.status))).slice(0, 10);
  const lines = sorted.map((r) => {
    const age = Math.floor((now.getTime() - r.created_at.getTime()) / 86_400_000);
    const desc = r.description.replace(/\s+/g, " ");
    return `• ${r.issue_code} ${r.project.project_code} — ${r.status}${open(r.status) ? ` (${age} วัน)` : ""}\n  ${desc.length > 40 ? desc.slice(0, 39) + "…" : desc}`;
  });
  return ["ปัญหาที่คุณแจ้ง (5 วันล่าสุด + ที่ยังค้าง):", ...lines].join("\n");
}
