/**
 * คำสั่งเพิ่มเติมของ LINE OA (ตอบกลับในแชท — reply ไม่นับโควต้าข้อความฟรี)
 *   โปรเจกต์ <รหัส>         สรุปโปรเจกต์
 *   ISS-xxxx               สถานะปัญหา
 *   งานวันนี้ / งานเลยกำหนด  งานของฉัน
 *   แผนวันนี้ / แผนพรุ่งนี้    แผนออกหน้างานของแผนก
 *   ยกเลิก ISS-xxxx         ผู้แจ้งยกเลิกปัญหาที่แจ้งผิด
 *   อัปเดต <รหัส> [ลำดับ] 50%  อัปเดตความคืบหน้างานของฉัน
 */
import { prisma } from "@/lib/prisma";
import { lineErrorText } from "@/lib/line";
import { audit } from "@/lib/logger";
import { issueTypeLabel } from "@/constants/issueTypes";
import { canEditTask, getProjectAccess, type SessionContext } from "@/lib/permissions";
import { updateProjectAndParentTasks } from "@/lib/taskUpdater";
import { updateProjectIssueStatus } from "@/lib/issueService";
import { updateTaskStatusCore } from "@/lib/taskStatusService";
import { isCancelStatus, isDoneStatus } from "@/constants/status";
import { projectCodeKey } from "@/utils/projectCode";
import { shortPersonName } from "@/utils/personName";
import { formatDateDDMMYYYY, formatDateTime, todayBangkok, toYMD } from "@/utils/date";
import { isTaskOverdue, taskProgressPatch } from "@/utils/status";
import { addDays } from "@/utils/week";
import { assignedToUserWhere } from "@/lib/taskAssignees";

const MAX_LINES = 10;

/** วันนี้ตามเวลาไทย "YYYY-MM-DD" */
export function bangkokToday(now = new Date()): string {
  return todayBangkok(now);
}

const short = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const isMine = (assignee: string | null, userId: string) =>
  String(assignee || "").split(",").map((x) => x.trim()).includes(userId);

/** แยกคำสั่ง — คืน null ถ้าไม่ใช่คำสั่งเหล่านี้ */
export type LineCommand =
  | { kind: "project"; code: string }
  | { kind: "issue"; code: string }
  | { kind: "tasks"; when: "today" | "overdue" }
  | { kind: "plans"; offset: 0 | 1 }
  | { kind: "cancelIssue"; code: string }
  | { kind: "progress"; code: string; index: number | null; percent: number };

export function parseLineCommand(text: string): LineCommand | null {
  const t = text.trim().replace(/\s+/g, " ");
  const lower = t.toLowerCase();
  let m: RegExpMatchArray | null;
  if ((m = t.match(/^(?:โปรเจกต์|โปรเจค|โครงการ|project)\s+(.+)$/i))) return { kind: "project", code: m[1].trim() };
  if ((m = t.match(/^(?:ยกเลิก|cancel)\s+(ISS-[\w-]+)$/i))) return { kind: "cancelIssue", code: m[1].toUpperCase() };
  if ((m = t.match(/^(?:สถานะ\s+)?(ISS-[\w-]+)$/i))) return { kind: "issue", code: m[1].toUpperCase() };
  if (["งานวันนี้", "today"].includes(lower)) return { kind: "tasks", when: "today" };
  if (["งานเลยกำหนด", "งานค้าง", "overdue"].includes(lower)) return { kind: "tasks", when: "overdue" };
  if (["แผนวันนี้", "plans today"].includes(lower)) return { kind: "plans", offset: 0 };
  if (["แผนพรุ่งนี้", "plans tomorrow"].includes(lower)) return { kind: "plans", offset: 1 };
  if ((m = t.match(/^(?:อัปเดต|อัพเดท|อัพเดต|update)\s+(\S+)(?:\s+#?(\d{1,2}))?\s+(\d{1,3})\s*%?$/i))) {
    const percent = Number(m[3]);
    if (percent > 100) return null;
    return { kind: "progress", code: m[1], index: m[2] ? Number(m[2]) : null, percent };
  }
  return null;
}

async function findProjectByCode(code: string) {
  const key = projectCodeKey(code);
  const all = await prisma.project.findMany({ select: { id: true, project_code: true } });
  const hit = all.find((p) => projectCodeKey(p.project_code) === key);
  return hit ? prisma.project.findUnique({
    where: { id: hit.id },
    include: { managers: { select: { user: { select: { name_en: true, name_th: true, nickname: true, email: true } } } } },
  }) : null;
}

/** มีโปรเจกต์รหัสนี้ในระบบไหม (ไม่สนตัวพิมพ์/เลขศูนย์นำหน้า) */
export async function projectExists(code: string): Promise<boolean> {
  return Boolean(await findProjectByCode(code));
}

/** โปรเจกต์ <รหัส> หรือพิมพ์รหัสเพียว ๆ */
export async function projectSummaryText(ctx: SessionContext, code: string): Promise<string> {
  const p = await findProjectByCode(code);
  if (!p || p.project_code === "NONE") return `ไม่พบโปรเจกต์ ${code}`;
  const access = await getProjectAccess(ctx);
  const head = [
    `${p.project_code} · ${p.project_name}`,
    p.client_name ? `ลูกค้า: ${p.client_name}` : null,
    `สถานะ: ${p.status}${p.progress ? ` · ${p.progress}%` : ""}`,
    p.start_date || p.end_date ? `ช่วงเวลา: ${formatDateDDMMYYYY(p.start_date) || "-"} – ${formatDateDDMMYYYY(p.end_date) || "-"}` : null,
    `ผู้รับผิดชอบ: ${p.managers.map((m) => shortPersonName(m.user)).join(", ") || "-"}`,
  ].filter(Boolean) as string[];
  if (!(access.all || access.ids.has(p.id))) {
    return [...head, "", "(โปรเจกต์แผนกอื่น — ดูได้เฉพาะสรุป แจ้งปัญหาได้)"].join("\n");
  }
  const today = bangkokToday();
  const [tasks, issues] = await Promise.all([
    prisma.task.findMany({ where: { project_id: p.id }, select: { status: true, due_date: true } }),
    prisma.projectIssue.findMany({
      where: { project_id: p.id, status: { in: ["Open", "In Progress"] } },
      select: { issue_code: true, description: true, status: true },
      orderBy: { created_at: "desc" },
      take: 3,
    }),
  ]);
  const open = tasks.filter((t) => !isDoneStatus(t.status) && !isCancelStatus(t.status));
  const overdue = open.filter((t) => t.due_date && t.due_date.slice(0, 10) < today).length;
  const openIssues = await prisma.projectIssue.count({ where: { project_id: p.id, status: { in: ["Open", "In Progress"] } } });
  return [
    ...head,
    `งาน: ค้าง ${open.length} / ทั้งหมด ${tasks.length}${overdue ? ` · เลยกำหนด ${overdue}` : ""}`,
    `ปัญหาค้าง: ${openIssues}`,
    ...issues.map((i) => `• ${i.issue_code} (${i.status}) ${short(i.description.replace(/\s+/g, " "), 40)}`),
  ].join("\n");
}

async function findIssue(code: string) {
  return prisma.projectIssue.findFirst({
    where: { issue_code: { equals: code, mode: "insensitive" } },
    include: { project: { select: { id: true, project_code: true, project_name: true } } },
  });
}

/** ISS-xxxx */
export async function issueDetailText(ctx: SessionContext, code: string): Promise<string> {
  const i = await findIssue(code);
  if (!i) return `ไม่พบปัญหา ${code}`;
  const access = await getProjectAccess(ctx);
  if (i.reported_by_id !== ctx.id && !(access.all || access.ids.has(i.project_id))) {
    return `ไม่มีสิทธิ์ดูปัญหา ${code}`;
  }
  return [
    `${i.issue_code} · ${i.project.project_code}`,
    i.project.project_name,
    `สถานะ: ${i.status}${i.severity && i.severity !== "normal" ? ` · ${i.severity === "stop" ? "เครื่องหยุด" : "กระทบการผลิต"}` : ""}`,
    `ผู้แจ้ง: ${i.reporter_name} · ${formatDateTime(i.created_at)}`,
    i.issue_type ? `ประเภท: ${issueTypeLabel(i.issue_type)}` : null,
    i.estimated_delay_days != null ? `ประเมินล่าช้า: ${i.estimated_delay_days} วัน` : null,
    i.acknowledged_at ? `รับเรื่อง: ${formatDateTime(i.acknowledged_at)}` : null,
    i.resolved_at ? `ปิด: ${formatDateTime(i.resolved_at)}` : null,
    "",
    short(i.description, 300),
    i.resolution_note ? `\nวิธีแก้: ${short(i.resolution_note, 200)}` : null,
  ].filter((x) => x !== null).join("\n");
}

/** ยกเลิก ISS-xxxx (เฉพาะผู้แจ้ง และยังไม่ปิด) */
export async function cancelIssueText(ctx: SessionContext, code: string): Promise<string> {
  const i = await findIssue(code);
  if (!i) return `ไม่พบปัญหา ${code}`;
  if (i.reported_by_id !== ctx.id) return `ยกเลิกได้เฉพาะปัญหาที่คุณแจ้งเองครับ`;
  if (i.status === "Resolved" || i.status === "Closed") return `${i.issue_code} ปิดไปแล้ว (${i.status})`;
  const res = await updateProjectIssueStatus({ ctx, issueIdOrCode: i.id, newStatus: "Closed", resolutionNote: "ยกเลิกโดยผู้แจ้ง (แจ้งผิด)", cancelled: true, source: "LINE" });
  return res.ok ? `ยกเลิก ${i.issue_code} แล้วครับ` : `ยกเลิกไม่สำเร็จ: ${lineErrorText(res)}`;
}

async function myOpenTasks(userId: string) {
  const rows = await prisma.task.findMany({
    where: assignedToUserWhere(userId),
    include: { project: { select: { project_code: true, project_name: true } } },
    orderBy: [{ due_date: "asc" }, { created_at: "asc" }],
  });
  return rows.filter((t) => isMine(t.assignee_id, userId) && !isDoneStatus(t.status) && !isCancelStatus(t.status));
}

/** งานวันนี้ / งานเลยกำหนด */
export async function myTasksText(ctx: SessionContext, when: "today" | "overdue"): Promise<string> {
  // กติกาเดียวกับเว็บ: เลยกำหนด = เลย 09:00 น. ของวันถัดจาก due (เวลาไทย); วันนี้ = due ตรงกับวันนี้
  const today = bangkokToday();
  const now = new Date();
  const tasks = (await myOpenTasks(ctx.id)).filter((t) => {
    const due = toYMD(t.due_date);
    if (!due) return false;
    return when === "today" ? due === today : isTaskOverdue(t.status || "", t.due_date, now);
  });
  if (!tasks.length) return when === "today" ? "วันนี้ไม่มีงานที่ครบกำหนดครับ" : "ไม่มีงานที่เลยกำหนดครับ 👍";
  const lines = tasks.slice(0, MAX_LINES).map((t) => {
    const due = formatDateDDMMYYYY(t.due_date);
    return `• ${t.project?.project_code || "-"} ${short(t.task_name, 40)} (${t.percent_complete || 0}%${when === "overdue" ? `, ส่ง ${due}` : ""})`;
  });
  const more = tasks.length > MAX_LINES ? [`…และอีก ${tasks.length - MAX_LINES} งาน`] : [];
  return [when === "today" ? `งานที่ครบกำหนดวันนี้ (${tasks.length}):` : `งานที่เลยกำหนด (${tasks.length}):`, ...lines, ...more].join("\n");
}

/** แผนวันนี้ / แผนพรุ่งนี้ — แผนของคนในแผนกเดียวกัน */
export async function plansText(ctx: SessionContext, offset: 0 | 1): Promise<string> {
  const day = addDays(bangkokToday(), offset);
  const me = await prisma.user.findUnique({ where: { id: ctx.id }, select: { department_id: true } });
  const team = me?.department_id
    ? await prisma.user.findMany({ where: { department_id: me.department_id }, select: { id: true, name_en: true, name_th: true, nickname: true, email: true } })
    : [];
  const people = new Map(team.map((u) => [u.id, shortPersonName(u)]));
  if (ctx.id && !people.has(ctx.id)) people.set(ctx.id, "คุณ");
  const from = addDays(day, -31);
  // ผู้ร่วมอ่านจาก companions (ตาราง PlanMember มาจาก backfill ครั้งเดียวและไม่ถูกอัปเดต)
  const companionIds = (p: { companions: string | null }) =>
    String(p.companions || "").split(",").map((s) => s.trim()).filter(Boolean);
  const plans = (
    await prisma.plan.findMany({
      where: { start_date: { gte: from, lte: day + "￿" } },
      include: { project: { select: { project_code: true } } },
    })
  ).filter((p) => people.has(p.user_id || "") || companionIds(p).some((id) => people.has(id)));
  const onDay = plans.filter((p) => {
    const start = String(p.start_date || "").slice(0, 10);
    const days = Math.max(1, parseInt(String(p.duration_days || "1"), 10) || 1);
    return start <= day && day <= addDays(start, days - 1);
  });
  const label = offset === 0 ? "วันนี้" : "พรุ่งนี้";
  if (!onDay.length) return `${label} (${formatDateDDMMYYYY(day)}) ไม่มีแผนออกหน้างานของแผนกครับ`;
  onDay.sort((a, b) => String(a.start_time || "99").localeCompare(String(b.start_time || "99")));
  const lines = onDay.slice(0, MAX_LINES).map((p) => {
    const ids = [p.user_id, ...companionIds(p)].filter(Boolean) as string[];
    const names = [...new Set(ids)].map((id) => people.get(id)).filter(Boolean).join(", ");
    const time = p.start_time ? `${p.start_time}${p.end_time ? `–${p.end_time}` : ""} ` : "";
    return `• ${time}${p.location || "แผนงาน"}${p.project ? ` (${p.project.project_code})` : ""} — ${names || "-"}`;
  });
  return [`แผนของแผนก${label} (${formatDateDDMMYYYY(day)}):`, ...lines].join("\n");
}

/** อัปเดต <รหัส> [ลำดับ] <n>% — งานของฉันในโปรเจกต์นั้น */
export async function progressText(ctx: SessionContext, code: string, index: number | null, percent: number): Promise<string> {
  const key = projectCodeKey(code);
  const tasks = (await myOpenTasks(ctx.id)).filter((t) => t.project && projectCodeKey(t.project.project_code) === key);
  if (!tasks.length) return `ไม่พบงานที่ยังไม่เสร็จของคุณในโปรเจกต์ ${code}`;
  if (tasks.length > 1 && index === null) {
    return [
      `คุณมี ${tasks.length} งานใน ${tasks[0].project!.project_code} ระบุลำดับด้วย เช่น "อัปเดต ${tasks[0].project!.project_code} 1 ${percent}%":`,
      ...tasks.slice(0, MAX_LINES).map((t, i) => `${i + 1}) ${short(t.task_name, 45)} (${t.percent_complete || 0}%)`),
    ].join("\n");
  }
  const task = index === null ? tasks[0] : tasks[index - 1];
  if (!task) return `ไม่มีงานลำดับ ${index} ใน ${code}`;
  const project = await prisma.project.findUnique({ where: { id: task.project_id } });
  if (!(await canEditTask(ctx, task, project))) return `ไม่มีสิทธิ์แก้งานนี้ครับ`;
  if (percent === 100) {
    const res = await updateTaskStatusCore({ ctx, taskId: task.id, newStatus: "Done", source: "LINE" });
    return res.ok ? `อัปเดต "${short(task.task_name, 40)}" เป็น Done (100%) แล้วครับ` : `อัปเดตไม่สำเร็จ: ${lineErrorText(res)}`;
  }
  // งานหลักที่มีงานย่อย: % คำนวณจากงานย่อย (กติกาเดียวกับเว็บ)
  const activeChildren = await prisma.task.count({
    where: { parent_task_id: task.id, NOT: { status: { contains: "cancel", mode: "insensitive" } } },
  });
  if (activeChildren > 0) return `"${short(task.task_name, 40)}" เป็นงานหลัก ความคืบหน้าคำนวณจากงานย่อย กรุณาอัปเดตที่งานย่อยครับ`;

  // สถานะ / % / ล่าช้า — สูตรเดียวกับเว็บ (เช่น To Do + 30% → In Progress)
  const patch = taskProgressPatch({ existing: task, percent, today: todayBangkok() });
  const newStatus = patch.status;
  await prisma.task.update({
    where: { id: task.id },
    data: {
      percent_complete: patch.percent_complete,
      is_delay: patch.is_delay,
      ...(newStatus !== task.status ? { status: newStatus } : {}),
    },
  });
  await updateProjectAndParentTasks(task.project_id);
  // บันทึกใน Activity Log เหมือนการแก้จากเว็บ (ไม่ให้การบันทึก log ทำให้คำสั่งล้ม)
  await audit(ctx, {
    action: "UPDATE TASK PROGRESS",
    entity_type: "task",
    entity_id: task.id,
    project_id: task.project_id,
    label: `${task.project?.project_code || ""} · ${task.task_name}`,
    details: {
      percent_complete: { from: task.percent_complete ?? null, to: String(percent) },
      ...(newStatus !== task.status ? { status: { from: task.status, to: newStatus } } : {}),
    },
    source: "LINE",
  }).catch((e) => console.error("progressText audit failed:", e));
  return `อัปเดต "${short(task.task_name, 40)}" เป็น ${percent}% แล้วครับ`;
}
