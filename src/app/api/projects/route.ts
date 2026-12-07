import { safeErrorMessage, uniqueViolationField } from "@/lib/apiError";
import { serializeProject } from "@/lib/serialize";
import { parseJson, projectCreatePayload } from "@/lib/validation";
import { NextRequest, NextResponse } from "next/server";
import { getSessionContext, getProjectAccess, getRolePermissions, invalidateProjectAccessCache } from "@/lib/permissions";
import { pageMeta, parsePaging } from "@/lib/paging";
import { resolveProjectRelations, syncProjectRelations } from "@/lib/projectRelations";
import { resolveDepartmentCodes } from "@/lib/projectAccessCore";
import { v7 as uuidv7 } from "uuid";
import { revalidatePath } from "next/cache";
import { audit } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { normalizeNewProjectCode } from "@/utils/projectCode";
import { createTasksFromTemplateTx, loadTemplateForUse, type TemplateForUse } from "@/lib/projectTemplateService";
import { updateProjectAndParentTasks } from "@/lib/taskUpdater";
import { isValidDateStr } from "@/utils/week";
import { invalidateDataCache } from "@/lib/dataCache";

const normalizeProjectCode = (code: string) => {
  return (code || "").toUpperCase().replace(/(^|\D)0+(?=\d)/g, '$1');
};

export async function POST(req: NextRequest) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });

    const parsed = await parseJson(req, projectCreatePayload);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    const { project_name, client_name, start_date, end_date, status, priority, project_email_update, color, progress } = body;

    if (!body.project_code || !project_name) {
      return NextResponse.json({ status: "error", message: "Missing required fields" }, { status: 400 });
    }

    // รหัสต้องเป็น ปี(2 หลัก) + ประเภท(ตัวอักษร) + เลขที่ เช่น 26M030
    const project_code = normalizeNewProjectCode(String(body.project_code));
    if (!project_code) {
      return NextResponse.json(
        { status: "error", message: "Project code must be a 2-digit year + type letters + number, e.g. 26M030" },
        { status: 400 }
      );
    }

    // Check for duplicate project code
    const normalizedInputCode = normalizeProjectCode(project_code);
    const existingProjects = await prisma.project.findMany();
    
    const isDuplicate = existingProjects.some(p => {
      if (!p.project_code) return false;
      return normalizeProjectCode(p.project_code) === normalizedInputCode;
    });

    if (isDuplicate) {
      return NextResponse.json({ status: "error", message: "Project Code already exists. Please use a unique code." }, { status: 400 });
    }

    const id = uuidv7();

    // แผนก / ผู้รับผิดชอบหลายคน / ลูกค้า / โปรเจกต์อ้างอิง
    const rel = await resolveProjectRelations(body);
    if (rel.error) {
      return NextResponse.json({ status: "error", message: rel.error }, { status: 400 });
    }

    // ผู้ที่ไม่ใช่สิทธิ์ทั้งองค์กร: โปรเจกต์ต้องมีแผนกของตัวเองอยู่ด้วยเสมอ
    let departmentCodes = rel.departmentCodes || [];
    const perms = await getRolePermissions(ctx);
    // role ที่ไม่มีสิทธิ์แก้ไขโปรเจกต์ (เช่น ผู้บริหารที่ดูอย่างเดียว / ผู้ใช้รออนุมัติ) สร้างโปรเจกต์ไม่ได้
    if (perms.projectEditScope === "NONE") {
      return NextResponse.json({ status: "error", message: "Forbidden: Your role cannot create projects." }, { status: 403 });
    }
    if (perms.projectEditScope !== "GLOBAL") {
      const departments = await prisma.department.findMany({
        select: { id: true, department_id: true, name: true },
      });
      const mine = resolveDepartmentCodes(ctx.department || "", departments).codes[0];
      if (!mine) {
        return NextResponse.json({ status: "error", message: "Forbidden: You must belong to a department to create projects." }, { status: 403 });
      }
      if (!departmentCodes.includes(mine)) departmentCodes = [mine, ...departmentCodes];
    }
    const managerIds = rel.managerIds || [];

    // เทมเพลต (ไม่บังคับ): โหลด/ตรวจก่อนเปิด transaction — วันของงานนับจากวันเริ่มโปรเจกต์
    let template: TemplateForUse | null = null;
    if (body.template_id) {
      if (!isValidDateStr(start_date)) {
        return NextResponse.json({ status: "error", message: "Set a start date to create tasks from a template" }, { status: 400 });
      }
      const tpl = await loadTemplateForUse(ctx, body.template_id);
      if (!tpl.ok) return NextResponse.json({ status: "error", message: tpl.message }, { status: tpl.status });
      template = tpl.data;
    }
    let templateTasks = 0;

    const newProject = await prisma.$transaction(async (tx) => {
      const created = await tx.project.create({
        data: {
          id,
          project_code,
          project_name,
          client_name: rel.customer ? rel.customer.display : (client_name || ""),
          customer_id: rel.customer ? rel.customer.id : null,
          parent_project_id: rel.parentProjectId ?? null,
          manager_id: managerIds[0] || null,
          start_date: start_date || "",
          end_date: end_date || "",
          status: status || "Planning",
          priority: priority || "Medium",
          department: departmentCodes.join(", "),
          progress: progress || "",
          project_email_update: project_email_update || "",
          color: color || "#10b981"
        }
      });
      await syncProjectRelations(tx, id, { departmentCodes, managerIds });
      // งานจากเทมเพลตอยู่ใน transaction เดียวกัน — พลาดตรงไหนก็ไม่มีโปรเจกต์ครึ่งๆ
      if (template) templateTasks = await createTasksFromTemplateTx(tx, { projectId: id, template, anchor: String(start_date).slice(0, 10) });

      return created;
    });
    invalidateProjectAccessCache();
    if (templateTasks) await updateProjectAndParentTasks(id);

    await audit(ctx, {
      action: "CREATE PROJECT",
      entity_type: "project",
      entity_id: id,
      project_id: id,
      label: `${project_code} - ${project_name}`,
      details: {
        status: newProject.status,
        start_date: newProject.start_date,
        end_date: newProject.end_date,
        customer_id: newProject.customer_id,
        departments: departmentCodes,
        managers: managerIds,
        ...(template ? { template: { id: template.id, name: template.name, tasks_added: templateTasks } } : {}),
      },
    });

    invalidateDataCache("projects", "tasks");
    revalidatePath("/", "layout");
    return NextResponse.json({ status: "success", message: "Project created successfully", data: newProject });
  } catch (error: unknown) {
    const err = error as Error;
    console.error("API error creating project:", err);
    if (uniqueViolationField(error)?.includes("project_code")) {
      return NextResponse.json(
        { status: "error", message: "รหัสโปรเจกต์นี้เพิ่งถูกใช้ไป กรุณากดขอรหัสถัดไปใหม่" },
        { status: 409 }
      );
    }
    return NextResponse.json({ status: "error", message: safeErrorMessage(err, "Failed to create project") }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });

    const url = new URL(req.url);
    // lite=1 → เฉพาะรหัส/ชื่อ (ใช้ทำ dropdown/lookup) ให้ดึงได้มากกว่า แต่ข้อมูลเบา
    const lite = url.searchParams.get("lite") === "1";
    const paging = parsePaging(url.searchParams, lite ? { defaultLimit: 1000, maxLimit: 5000 } : { defaultLimit: 50, maxLimit: 200 });
    const search = (url.searchParams.get("search") || "").trim();

    // กรองสิทธิ์ + ค้นหา + แบ่งหน้าในฐานข้อมูล ไม่ดึงทั้งตารางมาตัดเอง
    const access = await getProjectAccess(ctx);
    const where = {
      AND: [
        access.all ? {} : { id: { in: [...access.ids] } },
        search
          ? {
              OR: [
                { project_name: { contains: search, mode: "insensitive" as const } },
                { project_code: { contains: search, mode: "insensitive" as const } },
                { client_name: { contains: search, mode: "insensitive" as const } },
              ],
            }
          : {},
      ],
    };
    const orderBy = [{ created_at: "desc" as const }, { id: "desc" as const }];

    const [total, rows] = await Promise.all([
      prisma.project.count({ where }),
      lite
        ? prisma.project.findMany({
            where,
            orderBy,
            skip: paging.skip,
            take: paging.limit,
            select: { id: true, project_code: true, project_name: true, client_name: true, status: true },
          })
        : prisma.project.findMany({ where, orderBy, skip: paging.skip, take: paging.limit }),
    ]);

    return NextResponse.json({
      status: "success",
      data: lite ? rows : rows.map((p) => serializeProject(p as Record<string, unknown>)),
      meta: pageMeta(total, paging),
    });
  } catch (error: unknown) {
    const err = error as Error;
    console.error("API error fetching projects:", err);
    return NextResponse.json({ status: "error", message: safeErrorMessage(err, "Failed to fetch projects") }, { status: 500 });
  }
}
