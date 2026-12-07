import { audit } from "@/lib/logger";
/**
 * LINE access: rich menu switching, suspend checks and "contact admin" relay.
 *
 * Rich menus (IDs in Vercel env, set by scripts/line/richmenu-publish.mjs):
 *  - DEFAULT_RICH_MENU_ID: 2 buttons (connect / contact admin), the OA default
 *  - MAIN_RICH_MENU_ID:    6 buttons, linked per user once their LINE is connected
 * Switching never throws: a LINE API error is logged and the caller carries on.
 */
import { v7 as uuidv7 } from "uuid";
import { prisma } from "@/lib/prisma";
import { pushLineMessage } from "@/lib/line";
import { canSpendQuota, getLineQuota } from "@/lib/lineQuota";
import { getQuota } from "@/lib/limitService";
import { OUTBOUND_TIMEOUT_MS } from "@/constants/http";
import { ADMIN_CONTACT_EMAIL } from "@/constants/admin";

const API = "https://api.line.me/v2/bot";

function token(): string | null {
  return process.env.LINE_CHANNEL_ACCESS_TOKEN?.trim() || null;
}

/** Give a connected person the 6-button menu. */
export async function linkMainRichMenu(lineUserId: string): Promise<boolean> {
  const t = token();
  const menuId = process.env.MAIN_RICH_MENU_ID?.trim();
  if (!t || !menuId || !lineUserId) return false;
  try {
    const res = await fetch(`${API}/user/${encodeURIComponent(lineUserId)}/richmenu/${encodeURIComponent(menuId)}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${t}` },
      signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
    });
    if (!res.ok) console.error("LINE link rich menu failed:", res.status);
    return res.ok;
  } catch (e) {
    console.error("LINE link rich menu error:", e);
    return false;
  }
}

/** Remove the per-user menu so the person falls back to the default (2-button) menu. */
export async function unlinkRichMenu(lineUserId: string): Promise<boolean> {
  const t = token();
  if (!t || !lineUserId) return false;
  try {
    const res = await fetch(`${API}/user/${encodeURIComponent(lineUserId)}/richmenu`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${t}` },
      signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
    });
    // 404 = no per-user menu linked, which is the state we want
    if (!res.ok && res.status !== 404) console.error("LINE unlink rich menu failed:", res.status);
    return res.ok || res.status === 404;
  } catch (e) {
    console.error("LINE unlink rich menu error:", e);
    return false;
  }
}

/** Is this LINE account suspended by an admin? (row kept so it can't relink itself) */
export async function isLineSuspended(lineUserId: string): Promise<boolean> {
  const row = await prisma.lineAccount.findUnique({ where: { line_user_id: lineUserId }, select: { suspended_at: true } });
  return Boolean(row?.suspended_at);
}

/** Is this system user's LINE suspended? (blocks connecting a new LINE account too) */
export async function isUserLineSuspended(userId: string): Promise<boolean> {
  const row = await prisma.lineAccount.findUnique({ where: { user_id: userId }, select: { suspended_at: true } });
  return Boolean(row?.suspended_at);
}

// ---------------------------------------------------------------------------
// Contact admin: press the button → type a message → it is forwarded to the admin's LINE
// ---------------------------------------------------------------------------
export const CONTACT_WAIT_MINUTES = 10;

/** Start waiting for this LINE user's message. Returns false when the 24-hour limit (quota.line_contact_daily) is used up. */
export async function startAdminContact(lineUserId: string, displayName: string | null, userId: string | null) {
  const since = new Date(Date.now() - 24 * 3600 * 1000);
  const sentToday = await prisma.lineContact.count({
    where: { line_user_id: lineUserId, status: "sent", created_at: { gte: since } },
  });
  if (sentToday >= (await getQuota("line_contact_daily"))) return { ok: false as const };
  await prisma.lineContact.updateMany({ where: { line_user_id: lineUserId, status: "waiting" }, data: { status: "expired" } });
  await prisma.lineContact.create({
    data: { id: uuidv7(), line_user_id: lineUserId, display_name: displayName, user_id: userId, status: "waiting" },
  });
  return { ok: true as const };
}

/** The open "waiting for message" contact of this LINE user, if any. */
export async function pendingAdminContact(lineUserId: string) {
  return prisma.lineContact.findFirst({
    where: {
      line_user_id: lineUserId,
      status: "waiting",
      created_at: { gte: new Date(Date.now() - CONTACT_WAIT_MINUTES * 60 * 1000) },
    },
    orderBy: { created_at: "desc" },
  });
}

export async function cancelAdminContact(lineUserId: string) {
  await prisma.lineContact.updateMany({ where: { line_user_id: lineUserId, status: "waiting" }, data: { status: "expired" } });
}

/** LINE accounts of the system administrators who receive contact messages. */
async function adminLineIds(): Promise<string[]> {
  const rows = await prisma.lineAccount.findMany({
    where: { suspended_at: null, user: { email: { equals: ADMIN_CONTACT_EMAIL, mode: "insensitive" } } },
    select: { line_user_id: true },
  });
  return rows.map((r) => r.line_user_id);
}

/** Forward the typed message to the admin's LINE. Status is saved either way. */
export async function forwardAdminContact(contactId: string, message: string): Promise<"sent" | "no_admin" | "no_quota" | "failed"> {
  const contact = await prisma.lineContact.findUnique({ where: { id: contactId } });
  if (!contact) return "failed";
  const text = message.trim().slice(0, 1000);
  const admins = await adminLineIds();
  let result: "sent" | "no_admin" | "no_quota" | "failed" = "failed";
  if (!admins.length) result = "no_admin";
  else if (!canSpendQuota(await getLineQuota(), admins.length, true)) result = "no_quota";
  else {
    const user = contact.user_id
      ? await prisma.user.findUnique({ where: { id: contact.user_id }, select: { name_en: true, name_th: true, email: true } })
      : null;
    const body = [
      "📩 ติดต่อผู้ดูแลระบบ (จาก LINE)",
      `ชื่อ LINE: ${contact.display_name || "-"}`,
      `LINE ID: ${contact.line_user_id}`,
      `บัญชีในระบบ: ${user ? `${user.name_en || user.name_th} (${user.email})` : "ยังไม่เชื่อม"}`,
      "",
      text,
    ].join("\n");
    let sent = 0;
    for (const to of admins) if (await pushLineMessage(to, [{ type: "text", text: body }])) sent++;
    result = sent > 0 ? "sent" : "failed";
  }
  await prisma.lineContact.update({
    where: { id: contactId },
    data: { message: text, status: result === "sent" ? "sent" : "failed" },
  });
  await audit(null, {
    action: "LINE CONTACT ADMIN",
    entity_type: "line",
    entity_id: contact.user_id || contact.line_user_id,
    label: contact.display_name || contact.line_user_id,
    details: { result, message: text },
    source: "LINE",
  });
  return result;
}
