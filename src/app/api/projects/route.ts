import { safeErrorMessage } from "@/lib/apiError";
import { serializeProject } from "@/lib/serialize";
import { parseJson, projectCreatePayload } from "@/lib/validation";
import { NextRequest, NextResponse } from "next/server";
import { getSessionContext, filterProjectsByDepartment, getRolePermissions, invalidateProjectAccessCache } from "@/lib/permissions";
import { resolveProjectRelations, syncProjectRelations } from "@/lib/projectRelations";
import { resolveDepartmentCodes } from "@/lib/projectAccessCore";
import { sanitizePhaseCodes, phaseTaskName } from "@/constants/projectPhases";
import { v7 as uuidv7 } from "uuid";
import { revalidatePath } from "next/cache";
import { logActivity } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { normalizeNewProjectCode } from "@/utils/projectCode";

const normalizeProjectCode = (code: string) => {
  return (code || "").toUpperCase().replace(/(^|\D)0+(?=\d)/g, '$1');
};

export async function POST(req: NextRequest) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });

    const parsed = await parseJson(req, projectCreatePayload);
    if (!parsed.ok) return parsed.response;
    const body: any = parsed.data;
    const { project_name, client_name, start_date, end_date, status, priority, project_email_update, color, progress } = body;

    if (!body.project_code || !project_name) {
      return NextResponse.json({ status: "error", message: "Missing required fields" }, { status: 400 });
    }

    // รหัสต้องเป็น ปี(2 หลัก) + ประเภท(ตัวอักษร) + เลขที่ เช่น 26M030
    const project_code = normalizeNewProjectCode(String(body.project_code));
    if (!project_code) {
      return NextResponse.json(
        { status: "error", message: "รหัสโปรเจกต์ต้องเป็น ปี 2 หลัก + ประเภท (ตัวอักษร) + เลขที่ เช่น 26M030" },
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
    if (perms.projectEditScope !== "GLOBAL") {
      const departments = await prisma.department.findMany({
        select: { id: true, department_id: true, name: true, department_name: true },
      });
      const mine = resolveDepartmentCodes(ctx.department || "", departments).codes[0];
      if (!mine) {
        return NextResponse.json({ status: "error", message: "Forbidden: You must belong to a department to create projects." }, { status: 403 });
      }
      if (!departmentCodes.includes(mine)) departmentCodes = [mine, ...departmentCodes];
    }
    const managerIds = rel.managerIds || [];
    const phases = sanitizePhaseCodes(body.phase_template);

    const newProject = await prisma.$transaction(async (tx) => {
      const created = await tx.project.create({
        data: {
          id,
          project_code,
          project_name,
          client_name: rel.customer ? rel.customer.display : (client_name || ""),
          customer_id: rel.customer ? rel.customer.id : null,
          parent_project_id: rel.parentProjectId ?? null,
          manager_id: managerIds[0] || "",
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

      // Template ขั้นงานมาตรฐาน: สร้าง task ตามลำดับ (วันที่ให้ทีมกำหนดเอง)
      if (phases.length) {
        await tx.task.createMany({
          data: phases.map((code, i) => ({
            id: uuidv7(),
            project_id: id,
            task_name: phaseTaskName(code),
            status: "To Do",
            task_order: String(i + 1).padStart(3, "0"),
            percent_complete: "0",
            custom_data: { phase: code },
          })),
        });
      }
      return created;
    });
    invalidateProjectAccessCache();

    if (ctx) {
      await logActivity(ctx.token, {
        action: 'CREATE PROJECT',
        project_id: id,
        project_name: `${project_code} - ${project_name}`,
        user_name: ctx.email,
        user_email: ctx.email
      });
    }

    revalidatePath("/", "layout");
    return NextResponse.json({ status: "success", message: "Project created successfully", data: newProject });
  } catch (error: unknown) {
    const err = error as Error;
    console.error("API error creating project:", err);
    return NextResponse.json({ status: "error", message: safeErrorMessage(err, "Failed to create project") }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });

    const url = new URL(req.url);
    const page = parseInt(url.searchParams.get("page") || "1", 10);
    const limit = parseInt(url.searchParams.get("limit") || "10000", 10); // default huge to not break existing clients temporarily
    const search = url.searchParams.get("search")?.toLowerCase() || "";

    // Fetch projects directly from Prisma
    const data = await prisma.project.findMany({
      orderBy: { created_at: 'desc' }
    });
    
    // Filter by department (using the helper)
    let filtered = await filterProjectsByDepartment(ctx, data);

    if (search) {
      filtered = filtered.filter(p =>
        (p.project_name || "").toLowerCase().includes(search) ||
        (p.project_code || "").toLowerCase().includes(search) ||
        (p.client_name || "").toLowerCase().includes(search)
      );
    }

    const total = filtered.length;
    const totalPages = Math.ceil(total / limit);
    const offset = (page - 1) * limit;
    const paginated = filtered.slice(offset, offset + limit);

    return NextResponse.json({
      status: "success",
      data: paginated.map((p) => serializeProject(p as Record<string, unknown>)),
      meta: { total, page, limit, totalPages }
    });
  } catch (error: unknown) {
    const err = error as Error;
    console.error("API error fetching projects:", err);
    return NextResponse.json({ status: "error", message: safeErrorMessage(err, "Failed to fetch projects") }, { status: 500 });
  }
}
