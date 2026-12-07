import { v7 as uuidv7 } from "uuid";
import { prisma } from "@/lib/prisma";
import { audit } from "@/lib/logger";
import { uniqueViolationField } from "@/lib/apiError";
import { getQuota } from "@/lib/limitService";
import { canShareSavedViews, isActiveContext, type SessionContext } from "@/lib/permissions";
import {
  SAVED_VIEW_CONFIG,
  type SavedViewDto,
  type SavedViewList,
  type SavedViewPage,
  type SavedViewVisibility,
} from "@/constants/savedViews";
import { canonicalViewQuery } from "@/utils/savedViews";

/**
 * Saved Views: view ส่วนตัว (PRIVATE) เห็นเฉพาะเจ้าของ, view ที่แชร์ (ORG) ทุกคนที่ใช้งานได้เห็น
 * ข้อมูลที่เห็นหลังเปิด view ยังกรองตามสิทธิ์ของผู้เปิดเสมอ — view เก็บแค่ตัวกรองใน URL
 * Audit: บันทึกเฉพาะ view ที่แชร์ (กระทบทุกคน)
 */

export type SavedViewResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: 401 | 403 | 404 | 409 | 422; message: string };

const fail = (status: 401 | 403 | 404 | 409 | 422, message: string) => ({ ok: false as const, status, message });

type Row = {
  id: string;
  page: string;
  name: string;
  query: string;
  visibility: string;
  owner_id: string;
  updated_at: Date;
  owner: { name_en: string; name_th: string; nickname: string | null };
};
const ROW_SELECT = {
  id: true,
  page: true,
  name: true,
  query: true,
  visibility: true,
  owner_id: true,
  updated_at: true,
  owner: { select: { name_en: true, name_th: true, nickname: true } },
} as const;

function toDto(r: Row, ctx: SessionContext): SavedViewDto {
  const mine = r.owner_id === ctx.id;
  return {
    id: r.id,
    page: r.page as SavedViewPage,
    name: r.name,
    query: r.query,
    visibility: r.visibility as SavedViewVisibility,
    owner_id: r.owner_id,
    owner_name: r.owner.name_en || r.owner.name_th || r.owner.nickname || "",
    is_mine: mine,
    // view ที่แชร์ของคนอื่น: แอดมินแก้/ลบได้ (เช่น เจ้าของลาออก)
    can_edit: mine || (r.visibility === "ORG" && ctx.isAdmin),
    updated_at: r.updated_at.toISOString(),
  };
}

const visibleTo = (ctx: SessionContext, page: SavedViewPage) => ({
  page,
  OR: [{ owner_id: ctx.id }, { visibility: "ORG" }],
});

/** view ที่เห็นได้ในหน้านี้ + view เริ่มต้นของผู้ใช้ */
export async function listSavedViews(ctx: SessionContext, page: SavedViewPage): Promise<SavedViewResult<SavedViewList>> {
  if (!isActiveContext(ctx)) return fail(403, "Forbidden");
  const [rows, def, canShare] = await Promise.all([
    prisma.savedView.findMany({ where: visibleTo(ctx, page), select: ROW_SELECT, orderBy: [{ name: "asc" }] }),
    prisma.savedViewDefault.findUnique({ where: { user_id_page: { user_id: ctx.id, page } }, select: { view_id: true } }),
    canShareSavedViews(ctx),
  ]);
  const views = rows.map((r) => toDto(r, ctx));
  // view ของตัวเองก่อน แล้วค่อย view ที่แชร์
  views.sort((a, b) => Number(b.is_mine) - Number(a.is_mine) || a.name.localeCompare(b.name));
  const defaultId = def && views.some((v) => v.id === def.view_id) ? def.view_id : null;
  return { ok: true, data: { views, default_id: defaultId, can_share: canShare } };
}

/** query ของ view เริ่มต้น (ใช้ตอนเปิดหน้าโดยไม่มีตัวกรอง) — null ถ้าไม่ได้ตั้ง/ไม่มีสิทธิ์เห็นแล้ว */
export async function defaultSavedView(ctx: SessionContext | null, page: SavedViewPage): Promise<{ id: string; query: string } | null> {
  if (!isActiveContext(ctx)) return null;
  const def = await prisma.savedViewDefault.findUnique({
    where: { user_id_page: { user_id: ctx.id, page } },
    select: { view: { select: { id: true, query: true, owner_id: true, visibility: true } } },
  });
  const v = def?.view;
  if (!v || (v.owner_id !== ctx.id && v.visibility !== "ORG")) return null;
  return { id: v.id, query: v.query };
}

async function underLimit(ownerId: string, page: SavedViewPage, visibility: SavedViewVisibility, exceptId?: string) {
  const where =
    visibility === "ORG"
      ? { page, visibility: "ORG", ...(exceptId ? { id: { not: exceptId } } : {}) }
      : { page, owner_id: ownerId, visibility: "PRIVATE", ...(exceptId ? { id: { not: exceptId } } : {}) };
  return (await prisma.savedView.count({ where })) < (await viewLimit(visibility));
}

const viewLimit = (v: SavedViewVisibility) => getQuota(v === "ORG" ? "saved_views_org" : "saved_views_private");

/** ชื่อซ้ำ (ไม่สนตัวพิมพ์) ของเจ้าของเดียวกันในหน้าเดียวกัน */
async function nameTaken(ownerId: string, page: SavedViewPage, name: string, exceptId?: string) {
  const hit = await prisma.savedView.findFirst({
    where: { owner_id: ownerId, page, name: { equals: name, mode: "insensitive" }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true },
  });
  return !!hit;
}

const limitMessage = async (v: SavedViewVisibility) => {
  const n = await viewLimit(v);
  return v === "ORG" ? `Up to ${n} shared views per page` : `Up to ${n} views per page — delete one first`;
};

const auditView = (ctx: SessionContext, action: string, v: { id: string; page: string; name: string }, details?: Record<string, unknown>) =>
  audit(ctx, {
    action,
    entity_type: "saved_view",
    entity_id: v.id,
    label: `${SAVED_VIEW_CONFIG[v.page as SavedViewPage]?.label ?? v.page} · ${v.name}`,
    details: details ?? null,
  });

export async function createSavedView(
  ctx: SessionContext,
  input: { page: SavedViewPage; name: string; query: string; visibility: SavedViewVisibility; make_default?: boolean }
): Promise<SavedViewResult<SavedViewDto>> {
  if (!isActiveContext(ctx)) return fail(403, "Forbidden");
  if (input.visibility === "ORG" && !(await canShareSavedViews(ctx))) return fail(403, "You cannot share views with everyone");
  const name = input.name.trim();
  const query = canonicalViewQuery(input.page, input.query);
  if (await nameTaken(ctx.id, input.page, name)) return fail(409, `You already have a view named "${name}"`);
  if (!(await underLimit(ctx.id, input.page, input.visibility))) return fail(422, await limitMessage(input.visibility));

  try {
    const row = await prisma.$transaction(async (tx) => {
      const created = await tx.savedView.create({
        data: { id: uuidv7(), owner_id: ctx.id, page: input.page, name, query, visibility: input.visibility },
        select: ROW_SELECT,
      });
      if (input.make_default) {
        await tx.savedViewDefault.upsert({
          where: { user_id_page: { user_id: ctx.id, page: input.page } },
          create: { user_id: ctx.id, page: input.page, view_id: created.id },
          update: { view_id: created.id },
        });
      }
      return created;
    });
    if (row.visibility === "ORG") await auditView(ctx, "CREATE SHARED VIEW", row, { v: 2, after: { name, query }, meta: { page: input.page } });
    return { ok: true, data: toDto(row, ctx) };
  } catch (e) {
    if (uniqueViolationField(e)) return fail(409, `You already have a view named "${name}"`);
    throw e;
  }
}

export async function updateSavedView(
  ctx: SessionContext,
  id: string,
  patch: { name?: string; query?: string; visibility?: SavedViewVisibility }
): Promise<SavedViewResult<SavedViewDto>> {
  if (!isActiveContext(ctx)) return fail(403, "Forbidden");
  const cur = await prisma.savedView.findUnique({ where: { id }, select: ROW_SELECT });
  // view ส่วนตัวของคนอื่น = ไม่มีอยู่สำหรับผู้ใช้นี้ (ไม่บอกว่ามี)
  if (!cur || (cur.owner_id !== ctx.id && cur.visibility !== "ORG")) return fail(404, "View not found");
  if (!toDto(cur, ctx).can_edit) return fail(403, "Only the owner can change this view");

  const page = cur.page as SavedViewPage;
  const name = patch.name?.trim() ?? cur.name;
  const query = patch.query !== undefined ? canonicalViewQuery(page, patch.query) : cur.query;
  const visibility = patch.visibility ?? (cur.visibility as SavedViewVisibility);
  if (visibility === "ORG" && cur.visibility !== "ORG" && !(await canShareSavedViews(ctx))) {
    return fail(403, "You cannot share views with everyone");
  }
  if (name.toLowerCase() !== cur.name.toLowerCase() && (await nameTaken(cur.owner_id, page, name, id))) {
    return fail(409, `A view named "${name}" already exists`);
  }
  if (visibility !== cur.visibility && !(await underLimit(cur.owner_id, page, visibility, id))) return fail(422, await limitMessage(visibility));

  try {
    const row = await prisma.$transaction(async (tx) => {
      const updated = await tx.savedView.update({ where: { id }, data: { name, query, visibility }, select: ROW_SELECT });
      // เลิกแชร์ → ค่าเริ่มต้นของคนอื่นที่ชี้ view นี้หายไปด้วย (เขามองไม่เห็นแล้ว)
      if (cur.visibility === "ORG" && visibility === "PRIVATE") {
        await tx.savedViewDefault.deleteMany({ where: { view_id: id, user_id: { not: cur.owner_id } } });
      }
      return updated;
    });
    if (cur.visibility === "ORG" || visibility === "ORG") {
      const before = { name: cur.name, query: cur.query, visibility: cur.visibility };
      const after = { name, query, visibility };
      const changed = (Object.keys(after) as (keyof typeof after)[]).filter((k) => before[k] !== after[k]);
      if (changed.length) await auditView(ctx, "UPDATE SHARED VIEW", row, { v: 2, before, after, changed_fields: changed, meta: { page } });
    }
    return { ok: true, data: toDto(row, ctx) };
  } catch (e) {
    if (uniqueViolationField(e)) return fail(409, `A view named "${name}" already exists`);
    throw e;
  }
}

export async function deleteSavedView(ctx: SessionContext, id: string): Promise<SavedViewResult<{ id: string }>> {
  if (!isActiveContext(ctx)) return fail(403, "Forbidden");
  const cur = await prisma.savedView.findUnique({ where: { id }, select: ROW_SELECT });
  if (!cur || (cur.owner_id !== ctx.id && cur.visibility !== "ORG")) return fail(404, "View not found");
  if (!toDto(cur, ctx).can_edit) return fail(403, "Only the owner can delete this view");
  // ค่าเริ่มต้นที่ชี้ view นี้ถูกลบตาม (FK onDelete: Cascade)
  await prisma.savedView.delete({ where: { id } });
  if (cur.visibility === "ORG") await auditView(ctx, "DELETE SHARED VIEW", cur, { v: 2, before: { name: cur.name, query: cur.query }, meta: { page: cur.page } });
  return { ok: true, data: { id } };
}

/** ตั้ง / ล้าง view เริ่มต้นของตัวเองในหน้านั้น (view ต้องเป็นของตัวเองหรือแชร์อยู่) */
export async function setDefaultSavedView(
  ctx: SessionContext,
  page: SavedViewPage,
  viewId: string | null
): Promise<SavedViewResult<{ default_id: string | null }>> {
  if (!isActiveContext(ctx)) return fail(403, "Forbidden");
  const key = { user_id_page: { user_id: ctx.id, page } };
  if (!viewId) {
    await prisma.savedViewDefault.deleteMany({ where: { user_id: ctx.id, page } });
    return { ok: true, data: { default_id: null } };
  }
  const v = await prisma.savedView.findUnique({ where: { id: viewId }, select: { id: true, page: true, owner_id: true, visibility: true } });
  if (!v || v.page !== page || (v.owner_id !== ctx.id && v.visibility !== "ORG")) return fail(404, "View not found");
  await prisma.savedViewDefault.upsert({ where: key, create: { user_id: ctx.id, page, view_id: v.id }, update: { view_id: v.id } });
  return { ok: true, data: { default_id: v.id } };
}
