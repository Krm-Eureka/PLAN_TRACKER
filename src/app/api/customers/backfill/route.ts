import { NextRequest, NextResponse } from "next/server";
import { v7 as uuidv7 } from "uuid";
import { prisma } from "@/lib/prisma";
import { getSessionContext, getRolePermissions } from "@/lib/permissions";
import { safeErrorMessage } from "@/lib/apiError";
import { audit } from "@/lib/logger";
import { normalizeCustomerName } from "@/utils/customerName";

/**
 * สร้างรายชื่อลูกค้าจากชื่อลูกค้า (client_name) ของโปรเจกต์เดิม แล้วผูกโปรเจกต์ให้ (แอดมิน)
 * body.apply = false → แสดงตัวอย่างเท่านั้น (ไม่เขียนอะไร)
 */
export async function POST(req: NextRequest) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    if ((await getRolePermissions(ctx)).projectEditScope !== "GLOBAL") {
      return NextResponse.json({ status: "error", message: "Forbidden" }, { status: 403 });
    }
    const body = await req.json().catch(() => ({}));
    const apply = body.apply === true;

    const [projects, customers] = await Promise.all([
      prisma.project.findMany({
        where: { customer_id: null },
        select: { id: true, project_code: true, client_name: true },
      }),
      prisma.customer.findMany(),
    ]);
    const byKey = new Map(customers.map((c) => [c.normalized_name, c]));

    type Group = { key: string; names: Map<string, number>; projectIds: string[]; codes: string[] };
    const groups = new Map<string, Group>();
    for (const p of projects) {
      const raw = (p.client_name || "").replace(/\s+/g, " ").trim();
      const key = normalizeCustomerName(raw);
      if (!key) continue;
      const g: Group = groups.get(key) || { key, names: new Map<string, number>(), projectIds: [], codes: [] };
      g.names.set(raw, (g.names.get(raw) || 0) + 1);
      g.projectIds.push(p.id);
      g.codes.push(p.project_code);
      groups.set(key, g);
    }

    const preview = [...groups.values()]
      .map((g) => {
        // ชื่อที่ใช้บ่อยที่สุดในกลุ่มเป็นชื่อหลัก
        const name = [...g.names.entries()].sort((a, b) => b[1] - a[1])[0][0];
        const existing = byKey.get(g.key);
        return {
          key: g.key,
          name,
          variants: [...g.names.keys()],
          project_count: g.projectIds.length,
          project_codes: g.codes.slice(0, 10),
          existing_customer: existing ? existing.id : null,
          projectIds: g.projectIds,
        };
      })
      .sort((a, b) => b.project_count - a.project_count);

    if (!apply) {
      return NextResponse.json({
        status: "success",
        data: {
          groups: preview.map((g) => ({ ...g, projectIds: undefined })),
          projects_without_customer: projects.length,
        },
      });
    }

    let createdCustomers = 0;
    let linkedProjects = 0;
    await prisma.$transaction(async (tx) => {
      for (const g of preview) {
        let customerId = g.existing_customer;
        let display = g.name;
        if (!customerId) {
          const isThai = /[฀-๿]/.test(g.name);
          const c = await tx.customer.create({
            data: {
              id: uuidv7(),
              name_en: isThai ? null : g.name,
              name_th: isThai ? g.name : null,
              normalized_name: g.key,
            },
          });
          customerId = c.id;
          createdCustomers++;
        } else {
          const c = byKey.get(g.key)!;
          display = c.short_name_en || c.name_en || c.short_name_th || c.name_th || g.name;
        }
        const r = await tx.project.updateMany({
          where: { id: { in: g.projectIds }, customer_id: null },
          data: { customer_id: customerId, client_name: display },
        });
        linkedProjects += r.count;
      }
    }, { timeout: 60_000 });

    await audit(ctx, {
      action: "BACKFILL CUSTOMERS",
      entity_type: "customer",
      label: `Customer list from project names (${createdCustomers} new, ${linkedProjects} projects linked)`,
      details: { v: 2, after: { created_customers: createdCustomers, linked_projects: linkedProjects }, meta: { groups: preview.length } },
    });

    return NextResponse.json({ status: "success", data: { createdCustomers, linkedProjects } });
  } catch (error: unknown) {
    console.error("POST /api/customers/backfill error:", error);
    return NextResponse.json(
      { status: "error", message: safeErrorMessage(error, "Failed to build customer list") },
      { status: 500 }
    );
  }
}
