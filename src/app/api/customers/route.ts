import { audit } from "@/lib/logger";
import { NextRequest, NextResponse } from "next/server";
import { parseJson, customerPayload } from "@/lib/validation";
import { v7 as uuidv7 } from "uuid";
import { prisma } from "@/lib/prisma";
import { getSessionContext, getRolePermissions } from "@/lib/permissions";
import { safeErrorMessage, uniqueViolationField } from "@/lib/apiError";
import { customerDisplayName, customerKey, customerMatches } from "@/utils/customerName";

export const dynamic = "force-dynamic";

function clean(v: unknown, max = 200): string | null {
  const s = String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  return s || null;
}

/** รายชื่อลูกค้า (ทุกคนที่ login) — ?q= ค้นได้ทั้งชื่อเต็ม/ชื่อย่อ ไทย/อังกฤษ */
export async function GET(req: NextRequest) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });

    const sp = new URL(req.url).searchParams;
    const q = sp.get("q") || "";
    // ช่องค้นหาลูกค้าแสดงแค่ไม่กี่ตัวเลือก; หน้าตั้งค่าดึงทั้งหมด (ไม่ส่ง q)
    const limit = Math.min(Math.max(Number.parseInt(sp.get("limit") || (q ? "30" : "1000"), 10) || 30, 1), 1000);
    const rows = await prisma.customer.findMany({
      orderBy: { normalized_name: "asc" },
      include: { _count: { select: { projects: true } } },
    });
    const data = rows
      .filter((c) => customerMatches(c, q))
      .map((c) => ({
        id: c.id,
        name_en: c.name_en,
        name_th: c.name_th,
        short_name_en: c.short_name_en,
        short_name_th: c.short_name_th,
        display_name: customerDisplayName(c),
        project_count: c._count.projects,
      }))
      .slice(0, limit);
    return NextResponse.json({ status: "success", data });
  } catch (error: unknown) {
    console.error("GET /api/customers error:", error);
    return NextResponse.json(
      { status: "error", message: safeErrorMessage(error, "Failed to fetch customers") },
      { status: 500 }
    );
  }
}

/** เพิ่มลูกค้าใหม่ (ผู้ที่สร้าง/แก้โปรเจกต์ได้) — ถ้าชื่อซ้ำ (หลัง normalize) คืนรายการเดิม 409 */
export async function POST(req: NextRequest) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    const perms = await getRolePermissions(ctx);
    if (perms.projectEditScope === "NONE") {
      return NextResponse.json({ status: "error", message: "Forbidden" }, { status: 403 });
    }

    const parsed = await parseJson(req, customerPayload);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    const names = {
      name_en: clean(body.name_en),
      name_th: clean(body.name_th),
      short_name_en: clean(body.short_name_en, 40),
      short_name_th: clean(body.short_name_th, 40),
    };
    if (!names.name_en && !names.name_th) {
      return NextResponse.json(
        { status: "error", message: "Enter at least an English or a Thai customer name" },
        { status: 400 }
      );
    }
    const normalized_name = customerKey(names);
    if (!normalized_name) {
      return NextResponse.json({ status: "error", message: "Invalid customer name" }, { status: 400 });
    }

    const existing = await prisma.customer.findUnique({ where: { normalized_name } });
    if (existing) {
      return NextResponse.json(
        {
          status: "error",
          message: `Customer already exists: ${customerDisplayName(existing)}`,
          data: { ...existing, display_name: customerDisplayName(existing) },
        },
        { status: 409 }
      );
    }

    const created = await prisma.customer.create({
      data: { id: uuidv7(), ...names, normalized_name },
    });
    await audit(ctx, { action: "CREATE CUSTOMER", entity_type: "customer", entity_id: created.id, label: customerDisplayName(created) });
    return NextResponse.json(
      { status: "success", data: { ...created, display_name: customerDisplayName(created) } },
      { status: 201 }
    );
  } catch (error: unknown) {
    console.error("POST /api/customers error:", error);
    if (uniqueViolationField(error)?.includes("normalized_name")) {
      return NextResponse.json({ status: "error", message: "A customer with this name was just added. Refresh and pick it from the list." }, { status: 409 });
    }
    return NextResponse.json(
      { status: "error", message: safeErrorMessage(error, "Failed to create customer") },
      { status: 500 }
    );
  }
}
