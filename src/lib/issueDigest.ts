/**
 * สรุปปัญหารายวัน (ส่วนคำนวณล้วน — ทดสอบได้ ไม่แตะ DB/ไม่ส่งอะไร)
 * เวลาทั้งหมดคิดเป็นเวลาไทย (UTC+7)
 */

export type DigestIssue = {
  id: string;
  issue_code: string;
  project_id: string;
  project_code: string;
  project_name: string;
  reporter_name: string;
  description: string;
  status: string;
  severity: string;
  created_at: Date;
  acknowledged_at: Date | null;
  resolved_at: Date | null;
  resolution_note: string | null;
};

export type Digest = {
  day: string; // YYYY-MM-DD (ไทย)
  newToday: DigestIssue[];
  resolvedToday: DigestIssue[];
  open: (DigestIssue & { ageDays: number })[];
  counts: { newToday: number; resolvedToday: number; open: number; overdue: number };
};

const TZ_OFFSET_MS = 7 * 60 * 60 * 1000;
export const OVERDUE_DAYS = 3;

/** วันที่แบบไทย YYYY-MM-DD */
export function thaiDay(d: Date): string {
  return new Date(d.getTime() + TZ_OFFSET_MS).toISOString().slice(0, 10);
}

/** เวลาไทย HH:mm */
export function thaiTime(d: Date): string {
  return new Date(d.getTime() + TZ_OFFSET_MS).toISOString().slice(11, 16);
}

const isClosed = (s: string) => s === "Resolved" || s === "Closed";

export function buildDigest(issues: DigestIssue[], now: Date): Digest {
  const day = thaiDay(now);
  const newToday = issues
    .filter((i) => thaiDay(i.created_at) === day)
    .sort((a, b) => a.created_at.getTime() - b.created_at.getTime());
  const resolvedToday = issues
    .filter((i) => i.resolved_at && isClosed(i.status) && thaiDay(i.resolved_at) === day)
    .sort((a, b) => a.resolved_at!.getTime() - b.resolved_at!.getTime());
  const open = issues
    .filter((i) => !isClosed(i.status))
    .map((i) => ({ ...i, ageDays: Math.floor((now.getTime() - i.created_at.getTime()) / 86_400_000) }))
    // เครื่องหยุดขึ้นก่อน แล้วเรียงจากค้างนานสุด
    .sort((a, b) => (b.severity === "stop" ? 1 : 0) - (a.severity === "stop" ? 1 : 0) || b.ageDays - a.ageDays);
  return {
    day,
    newToday,
    resolvedToday,
    open,
    counts: {
      newToday: newToday.length,
      resolvedToday: resolvedToday.length,
      open: open.length,
      overdue: open.filter((i) => i.ageDays >= OVERDUE_DAYS).length,
    },
  };
}

/** มีอะไรให้ส่งไหม (ไม่ส่งวันที่ไม่มีเรื่องใหม่ ไม่มีเรื่องปิด และไม่มีเรื่องค้าง) */
export function digestHasContent(d: Digest): boolean {
  return d.counts.newToday + d.counts.resolvedToday + d.counts.open > 0;
}

export function formatDuration(from: Date, to: Date): string {
  const mins = Math.max(0, Math.round((to.getTime() - from.getTime()) / 60000));
  if (mins < 60) return `${mins} นาที`;
  const hrs = Math.round(mins / 6) / 10;
  if (hrs < 24) return `${hrs} ชม.`;
  return `${Math.round((hrs / 24) * 10) / 10} วัน`;
}

const SEVERITY_TH: Record<string, string> = { stop: "เครื่องหยุด", impact: "กระทบการผลิต" };
const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** ข้อความ LINE (ข้อความเดียว ไม่เกิน ~1,500 ตัวอักษร) */
export function renderDigestLineText(d: Digest, appUrl: string): string {
  const c = d.counts;
  const lines = [
    `สรุปปัญหาประจำวัน ${d.day.split("-").reverse().join("/")}`,
    `แจ้งใหม่ ${c.newToday} · แก้แล้ว ${c.resolvedToday} · ค้าง ${c.open}${c.overdue ? ` (เกิน ${OVERDUE_DAYS} วัน ${c.overdue})` : ""}`,
  ];
  if (d.open.length) {
    lines.push("", "ค้างนานสุด:");
    for (const i of d.open.slice(0, 5)) {
      const sev = SEVERITY_TH[i.severity] ? `[${SEVERITY_TH[i.severity]}] ` : "";
      lines.push(`• ${sev}${i.project_code} ${short(i.description.replace(/\s+/g, " "), 40)} (${i.ageDays} วัน, ${i.status})`);
    }
  }
  lines.push("", `ดูทั้งหมด: ${appUrl.replace(/\/$/, "")}/issues`);
  return lines.join("\n").slice(0, 1800);
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

/** อีเมล HTML */
export function renderDigestEmail(d: Digest, appUrl: string, recipientName: string): { subject: string; html: string } {
  const base = appUrl.replace(/\/$/, "");
  const c = d.counts;
  const dayTh = d.day.split("-").reverse().join("/");
  const subject = `สรุปปัญหาประจำวัน ${dayTh}: ใหม่ ${c.newToday} · แก้แล้ว ${c.resolvedToday} · ค้าง ${c.open}`;
  const link = (i: DigestIssue) => `${base}/projects/${encodeURIComponent(i.project_id)}?tab=issues`;
  const sev = (i: DigestIssue) =>
    SEVERITY_TH[i.severity]
      ? `<span style="color:${i.severity === "stop" ? "#dc2626" : "#c2410c"};font-weight:600">[${SEVERITY_TH[i.severity]}]</span> `
      : "";
  const td = 'style="padding:6px 8px;border-bottom:1px solid #e2e8f0;vertical-align:top;font-size:13px"';
  const th = 'style="padding:6px 8px;border-bottom:2px solid #cbd5e1;text-align:left;font-size:12px;color:#475569"';
  const table = (head: string[], rows: string[][]) =>
    `<table style="border-collapse:collapse;width:100%;margin:6px 0 18px">
      <tr>${head.map((h) => `<th ${th}>${h}</th>`).join("")}</tr>
      ${rows.map((r) => `<tr>${r.map((x) => `<td ${td}>${x}</td>`).join("")}</tr>`).join("")}
    </table>`;

  const parts = [
    `<p style="font-size:14px">เรียน ${esc(recipientName)}</p>`,
    `<p style="font-size:14px">สรุปปัญหาของโปรเจกต์ที่คุณดูแล ณ ${dayTh} 19:00 น.</p>`,
    `<p style="font-size:15px"><b>แจ้งใหม่ ${c.newToday}</b> · <b style="color:#059669">แก้แล้ว ${c.resolvedToday}</b> · <b style="color:#b45309">ค้าง ${c.open}</b>${
      c.overdue ? ` (เกิน ${OVERDUE_DAYS} วัน ${c.overdue})` : ""
    }</p>`,
  ];
  if (d.newToday.length) {
    parts.push(`<h3 style="font-size:15px;margin:16px 0 4px">แจ้งใหม่วันนี้</h3>`);
    parts.push(
      table(
        ["เวลา", "รหัส", "โปรเจกต์", "ผู้แจ้ง", "รายละเอียด", "สถานะ"],
        d.newToday.map((i) => [
          thaiTime(i.created_at),
          `<a href="${link(i)}">${esc(i.issue_code)}</a>`,
          esc(i.project_code),
          esc(i.reporter_name),
          sev(i) + esc(short(i.description, 160)),
          esc(i.status),
        ])
      )
    );
  }
  if (d.resolvedToday.length) {
    parts.push(`<h3 style="font-size:15px;margin:16px 0 4px">แก้ไขแล้ววันนี้</h3>`);
    parts.push(
      table(
        ["รหัส", "โปรเจกต์", "แจ้งเมื่อ", "แก้เมื่อ", "ใช้เวลา", "วิธีแก้"],
        d.resolvedToday.map((i) => [
          `<a href="${link(i)}">${esc(i.issue_code)}</a>`,
          esc(i.project_code),
          `${thaiDay(i.created_at).split("-").reverse().join("/")} ${thaiTime(i.created_at)}`,
          thaiTime(i.resolved_at!),
          formatDuration(i.created_at, i.resolved_at!),
          esc(short(i.resolution_note || "-", 120)),
        ])
      )
    );
  }
  if (d.open.length) {
    parts.push(`<h3 style="font-size:15px;margin:16px 0 4px">ยังค้างอยู่ (เรียงจากค้างนานสุด)</h3>`);
    parts.push(
      table(
        ["รหัส", "โปรเจกต์", "รายละเอียด", "ค้าง", "สถานะ", "รับเรื่องเมื่อ"],
        d.open.map((i) => [
          `<a href="${link(i)}">${esc(i.issue_code)}</a>`,
          esc(i.project_code),
          sev(i) + esc(short(i.description, 120)),
          `<span style="color:${i.ageDays >= OVERDUE_DAYS ? "#dc2626" : "#334155"}">${i.ageDays} วัน</span>`,
          esc(i.status),
          i.acknowledged_at ? `${formatDuration(i.created_at, i.acknowledged_at)} หลังแจ้ง` : "ยังไม่มีคนรับเรื่อง",
        ])
      )
    );
  }
  parts.push(
    `<p style="font-size:12px;color:#64748b">ดูทั้งหมดที่ <a href="${base}/issues">${base}/issues</a> · ปิดการรับอีเมลนี้ได้ที่หน้า Settings</p>`
  );
  return { subject, html: `<div style="font-family:Tahoma,Arial,sans-serif;color:#0f172a">${parts.join("\n")}</div>` };
}
