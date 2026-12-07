import { departmentLabel, findAssignableDepartment, listAssignableDepartments } from "@/lib/departmentService";
import { NextRequest, NextResponse } from "next/server";
import { parseJson, importPayload } from "@/lib/validation";
import { revalidatePath } from "next/cache";
import { v7 as uuidv7 } from "uuid";
import { prisma } from "@/lib/prisma";
import { getSessionContext, getRolePermissions, invalidateProjectAccessCache } from "@/lib/permissions";
import { safeErrorMessage } from "@/lib/apiError";
import { enforceRateLimit } from "@/lib/rateLimitGuard";
import { getQuota } from "@/lib/limitService";
import { audit } from "@/lib/logger";
import { normalizeNewProjectCode } from "@/utils/projectCode";
import { classifyRows } from "@/utils/sheetImport";
import { customerDisplayName, normalizeCustomerName } from "@/utils/customerName";
import { invalidateDataCache } from "@/lib/dataCache";

const isoDate = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "");

/**
 * นำเข้ารายชื่อโปรเจกต์ (แอดมิน)
 * body: { rows: [{ code, name, customer, start, end }], department, apply }
 * apply=false → ตรวจอย่างเดียว; apply=true → สร้างทั้งหมดใน transaction เดียว
 * ไม่เขียนทับโปรเจกต์ที่มีอยู่ และปฏิเสธทั้งชุดถ้ายังมีรหัสซ้ำ/รหัสผิด
 */
export async function POST(req: NextRequest) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    if ((await getRolePermissions(ctx)).projectEditScope !== "GLOBAL") {
      return NextResponse.json({ status: "error", message: "Forbidden" }, { status: 403 });
    }

    const parsed = await parseJson(req, importPayload);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    const maxRows = await getQuota("project_import_rows");
    if (body.rows.length > maxRows) {
      return NextResponse.json({ status: "error", message: `Up to ${maxRows} rows at a time` }, { status: 400 });
    }
    // นับเฉพาะการนำเข้าจริง (apply) — การตรวจตัวอย่างไม่นับ
    if (body.apply === true) {
      const limited = await enforceRateLimit("project_import", ctx.id);
      if (limited) return limited;
    }
    const input = body.rows;
    const rows = input.map((r: Record<string, unknown>) => ({
      code: normalizeNewProjectCode(String(r.code || "")),
      name: String(r.name || "").replace(/\s+/g, " ").trim().slice(0, 300),
      customer: String(r.customer || "").replace(/\s+/g, " ").trim().slice(0, 200),
      start: isoDate(r.start),
      end: isoDate(r.end),
    }));
    if (!rows.length) return NextResponse.json({ status: "error", message: "No rows to import" }, { status: 400 });

    const dept = String(body.department || "").trim();
    const department = dept
      ? await findAssignableDepartment(dept)
      : null;
    if (dept && !department) return NextResponse.json({ status: "error", message: "Department not found or not selectable" }, { status: 400 });

    const existing = await prisma.project.findMany({ select: { project_code: true } });
    const groups = classifyRows(rows, existing.map((p) => p.project_code));
    const problems = rows
      .map((r: { code: string | null; name: string }, i: number) => ({ i, code: r.code, name: r.name, group: groups[i] }))
      .filter((x: { group: string; name: string }) => x.group !== "ready" || !x.name);
    if (problems.length) {
      return NextResponse.json(
        { status: "error", message: `${problems.length} row(s) still need fixing (duplicate, invalid or existing code, or missing name)`, data: { problems } },
        { status: 400 }
      );
    }
    if (body.apply !== true) {
      return NextResponse.json({ status: "success", data: { ready: rows.length } });
    }

    const customers = await prisma.customer.findMany();
    const byKey = new Map(customers.map((c) => [c.normalized_name, c]));

    const result = await prisma.$transaction(
      async (tx) => {
        let createdCustomers = 0;
        const ids: string[] = [];
        for (const r of rows) {
          let customerId: string | null = null;
          let clientName = r.customer;
          const key = normalizeCustomerName(r.customer);
          if (key) {
            let c = byKey.get(key);
            if (!c) {
              const isThai = /[฀-๿]/.test(r.customer);
              c = await tx.customer.create({
                data: { id: uuidv7(), name_en: isThai ? null : r.customer, name_th: isThai ? r.customer : null, normalized_name: key },
              });
              byKey.set(key, c);
              createdCustomers++;
            }
            customerId = c.id;
            clientName = customerDisplayName(c);
          }
          const id = uuidv7();
          await tx.project.create({
            data: {
              id,
              project_code: r.code!,
              project_name: r.name,
              client_name: clientName,
              customer_id: customerId,
              start_date: r.start,
              end_date: r.end,
              status: "Planning",
              priority: "Medium",
              department: department?.department_id || "",
              manager_id: null,
              color: "#10b981",
            },
          });
          if (department) {
            await tx.projectDepartment.create({ data: { project_id: id, department_id: department.department_id } });
          }
          ids.push(id);
        }
        return { createdProjects: ids.length, createdCustomers };
      },
      { timeout: 120_000 }
    );

    invalidateProjectAccessCache();
    await audit(ctx, {
      action: "IMPORT PROJECTS",
      entity_type: "project",
      label: `Imported ${result.createdProjects} project(s) (${result.createdCustomers} new customer(s))`,
      details: { created_projects: result.createdProjects, created_customers: result.createdCustomers },
    });
    invalidateDataCache("projects", "tasks");
    revalidatePath("/projects");
    return NextResponse.json({ status: "success", data: result });
  } catch (error: unknown) {
    console.error("POST /api/projects/import error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Import failed") }, { status: 500 });
  }
}

/** รหัสโปรเจกต์ที่มีอยู่ (ใช้ในหน้า preview) */
export async function GET() {
  const ctx = await getSessionContext();
  if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
  if ((await getRolePermissions(ctx)).projectEditScope !== "GLOBAL") {
    return NextResponse.json({ status: "error", message: "Forbidden" }, { status: 403 });
  }
  const [projects, departments] = await Promise.all([
    prisma.project.findMany({ select: { project_code: true } }),
    listAssignableDepartments(),
  ]);
  return NextResponse.json({
    status: "success",
    data: {
      codes: projects.map((p) => p.project_code),
      departments: departments.map((d) => ({ department_id: d.department_id, label: departmentLabel(d) })),
    },
  });
}
