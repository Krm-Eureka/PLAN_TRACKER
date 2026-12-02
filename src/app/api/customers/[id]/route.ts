import { audit } from "@/lib/logger";
import { NextRequest, NextResponse } from "next/server";
import { parseJson, customerMergePayload, customerPayload } from "@/lib/validation";
import { prisma } from "@/lib/prisma";
import { getSessionContext, getRolePermissions } from "@/lib/permissions";
import { safeErrorMessage, uniqueViolationField } from "@/lib/apiError";
import { customerDisplayName, customerKey } from "@/utils/customerName";

function clean(v: unknown, max = 200): string | null {
  const s = String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  return s || null;
}

async function requireAdmin() {
  const ctx = await getSessionContext();
  if (!ctx) return { error: NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 }) };
  const perms = await getRolePermissions(ctx);
  if (perms.projectEditScope !== "GLOBAL") {
    return { error: NextResponse.json({ status: "error", message: "Forbidden" }, { status: 403 }) };
  }
  return { ctx };
}

/** แก้ชื่อลูกค้า (แอดมิน) — ชื่อที่แสดงในโปรเจกต์ (client_name) อัปเดตตาม */
export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireAdmin();
    if (auth.error) return auth.error;
    const { id } = await context.params;
    const current = await prisma.customer.findUnique({ where: { id } });
    if (!current) return NextResponse.json({ status: "error", message: "Not found" }, { status: 404 });

    const parsed = await parseJson(req, customerPayload);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    const names = {
      name_en: body.name_en !== undefined ? clean(body.name_en) : current.name_en,
      name_th: body.name_th !== undefined ? clean(body.name_th) : current.name_th,
      short_name_en: body.short_name_en !== undefined ? clean(body.short_name_en, 40) : current.short_name_en,
      short_name_th: body.short_name_th !== undefined ? clean(body.short_name_th, 40) : current.short_name_th,
    };
    if (!names.name_en && !names.name_th) {
      return NextResponse.json({ status: "error", message: "Enter an English or a Thai name" }, { status: 400 });
    }
    const normalized_name = customerKey(names);
    const clash = await prisma.customer.findUnique({ where: { normalized_name } });
    if (clash && clash.id !== id) {
      return NextResponse.json(
        { status: "error", message: `Same name as ${customerDisplayName(clash)} — use "Merge" instead` },
        { status: 409 }
      );
    }

    const updated = await prisma.$transaction(async (tx) => {
      const c = await tx.customer.update({ where: { id }, data: { ...names, normalized_name } });
      await tx.project.updateMany({ where: { customer_id: id }, data: { client_name: customerDisplayName(c) } });
      return c;
    });
    await audit(auth.ctx, { action: "UPDATE CUSTOMER", entity_type: "customer", entity_id: id, label: customerDisplayName(updated), details: names });
    return NextResponse.json({ status: "success", data: { ...updated, display_name: customerDisplayName(updated) } });
  } catch (error: unknown) {
    console.error("PATCH /api/customers/[id] error:", error);
    if (uniqueViolationField(error)?.includes("normalized_name")) {
      return NextResponse.json({ status: "error", message: 'Same name as another customer — use "Merge" instead' }, { status: 409 });
    }
    return NextResponse.json(
      { status: "error", message: safeErrorMessage(error, "Failed to update customer") },
      { status: 500 }
    );
  }
}

/**
 * รวมลูกค้าซ้ำ (แอดมิน): ย้ายโปรเจกต์ทั้งหมดของ {id} ไปที่ body.into แล้วลบ {id}
 */
export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireAdmin();
    if (auth.error) return auth.error;
    const { id } = await context.params;
    const parsed = await parseJson(req, customerMergePayload);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    const into = String(body.into || "");
    if (!into || into === id) {
      return NextResponse.json({ status: "error", message: "Choose the customer to merge into" }, { status: 400 });
    }
    const [from, target] = await Promise.all([
      prisma.customer.findUnique({ where: { id } }),
      prisma.customer.findUnique({ where: { id: into } }),
    ]);
    if (!from || !target) return NextResponse.json({ status: "error", message: "Not found" }, { status: 404 });

    const moved = await prisma.$transaction(async (tx) => {
      const r = await tx.project.updateMany({
        where: { customer_id: id },
        data: { customer_id: into, client_name: customerDisplayName(target) },
      });
      await tx.customer.delete({ where: { id } });
      return r.count;
    });
    await audit(auth.ctx, {
      action: "MERGE CUSTOMER",
      entity_type: "customer",
      entity_id: into,
      label: `${customerDisplayName(from)} → ${customerDisplayName(target)}`,
      details: { from_id: id, moved_projects: moved },
    });
    return NextResponse.json({ status: "success", data: { moved_projects: moved } });
  } catch (error: unknown) {
    console.error("POST /api/customers/[id] (merge) error:", error);
    return NextResponse.json(
      { status: "error", message: safeErrorMessage(error, "Failed to merge customers") },
      { status: 500 }
    );
  }
}
