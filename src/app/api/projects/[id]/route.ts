import { audit, changedFields } from "@/lib/logger";
import { safeErrorMessage, uniqueViolationField } from "@/lib/apiError";
import { parseJson, projectPayload } from "@/lib/validation";
import { NextRequest, NextResponse } from "next/server";
import { revalidatePath, revalidateTag } from "next/cache";
import { getSessionContext, canEditProject, filterProjectsByDepartment, getRolePermissions, invalidateProjectAccessCache, projectManagerIds, projectDepartmentCodes } from "@/lib/permissions";
import { resolveProjectRelations, syncProjectRelations } from "@/lib/projectRelations";
import { prisma } from "@/lib/prisma";
import { normalizeNewProjectCode } from "@/utils/projectCode";
import { updateProjectAndParentTasks } from "@/lib/taskUpdater";
import { isAdminRole } from "@/lib/roles";
import { Prisma } from "@prisma/client";
import { invalidateDataCache } from "@/lib/dataCache";

const normalizeProjectCode = (code: string) => {
  return (code || "").toUpperCase().replace(/(^|\D)0+(?=\d)/g, '$1');
};

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });

    const resolvedParams = await params;
    const projectId = resolvedParams.id;

    const project = await prisma.project.findFirst({
      where: {
        OR: [
          { id: projectId },
          { project_code: projectId }
        ]
      }
    });

    // กรองตามแผนกเหมือนหน้า list — ไม่มีสิทธิ์เห็นก็ตอบ 404 (ไม่บอกว่ามีอยู่จริง)
    const visible = project ? await filterProjectsByDepartment(ctx, [project]) : [];
    if (!project || visible.length === 0) {
      return NextResponse.json({ status: "error", message: "Project not found" }, { status: 404 });
    }

    return NextResponse.json({ status: "success", data: project });
  } catch (error: unknown) {
    const err = error as Error;
    console.error("API error fetching project:", err);
    return NextResponse.json({ status: "error", message: safeErrorMessage(err, "Failed to fetch project") }, { status: 500 });
  }
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });

    const resolvedParams = await params;
    const projectId = resolvedParams.id;
    const parsed = await parseJson(req, projectPayload);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;

    const existingProject = await prisma.project.findFirst({
      where: {
        OR: [
          { id: projectId },
          { project_code: projectId }
        ]
      }
    });
    
    if (!existingProject) {
      return NextResponse.json({ status: "error", message: "Project not found" }, { status: 404 });
    }
    
    if (!(await canEditProject(ctx, existingProject))) {
      return NextResponse.json({ status: "error", message: "Forbidden: You do not have permission to edit this project." }, { status: 403 });
    }
    
    const { project_code: rawProjectCode, project_name, client_name, start_date, end_date, status, priority, project_email_update, color, progress, custom_columns } = body;
    
    // เปลี่ยนรหัสได้ แต่รหัสใหม่ต้องเป็นรูปแบบ ปี+ประเภท+เลขที่ (รหัสเดิมที่ไม่ตรงรูปแบบ ถ้าไม่แก้ก็คงไว้ได้)
    let project_code: string | undefined = rawProjectCode || undefined;
    if (rawProjectCode && normalizeProjectCode(rawProjectCode) !== normalizeProjectCode(existingProject.project_code || "")) {
      const normalized = normalizeNewProjectCode(String(rawProjectCode));
      if (!normalized) {
        return NextResponse.json(
          { status: "error", message: "Project code must be a 2-digit year + type letters + number, e.g. 26M030" },
          { status: 400 }
        );
      }
      project_code = normalized;
    }

    if (project_code && normalizeProjectCode(project_code) !== normalizeProjectCode(existingProject.project_code || "")) {
      const normalizedInputCode = normalizeProjectCode(project_code);
      // เทียบแบบตัด 0 นำหน้า (26M30 = 26M030) เหมือนตอนสร้าง
      const others = await prisma.project.findMany({
        where: { id: { not: existingProject.id } },
        select: { project_code: true },
      });
      const duplicateProject = others.some(
        (p) => p.project_code && normalizeProjectCode(p.project_code) === normalizedInputCode
      );
      if (duplicateProject) {
        return NextResponse.json({ status: "error", message: "Project Code already exists. Please use a unique code." }, { status: 400 });
      }
    }

    // แผนก / ผู้รับผิดชอบหลายคน / ลูกค้า / โปรเจกต์อ้างอิง (undefined = ไม่ได้ส่งมา → คงค่าเดิม)
    const rel = await resolveProjectRelations(body, existingProject.id);
    if (rel.error) {
      return NextResponse.json({ status: "error", message: rel.error }, { status: 400 });
    }
    const current = await prisma.project.findUnique({
      where: { id: existingProject.id },
      select: {
        manager_id: true,
        department: true,
        managers: { select: { user_id: true } },
        departments: { select: { department_id: true } },
      },
    });
    const allDepartments = await prisma.department.findMany({
      select: { id: true, department_id: true, name: true },
    });
    const currentManagers = current ? projectManagerIds(current) : [];
    const currentDepts = current ? projectDepartmentCodes(current, allDepartments) : [];
    const sameSet = (a: string[], b: string[]) =>
      a.length === b.length && [...a].sort().join("|").toLowerCase() === [...b].sort().join("|").toLowerCase();

    const perms = await getRolePermissions(ctx);
    const isGlobal = perms.projectEditScope === "GLOBAL";
    const managersChanged = rel.managerIds !== undefined && !sameSet(rel.managerIds, currentManagers);
    // อนุญาตกำหนดแผนกครั้งแรก (เดิมว่าง) — เปลี่ยนแผนกที่มีอยู่แล้วต้องเป็นสิทธิ์ทั้งองค์กร
    const deptsChanged =
      rel.departmentCodes !== undefined && currentDepts.length > 0 && !sameSet(rel.departmentCodes, currentDepts);

    // เปลี่ยนรายชื่อผู้รับผิดชอบ: สิทธิ์ทั้งองค์กร หรือผู้รับผิดชอบปัจจุบันของโปรเจกต์นี้
    if (managersChanged && !isGlobal && !(ctx.id && currentManagers.includes(ctx.id))) {
      return NextResponse.json(
        { status: "error", message: "Forbidden: Only administrators or current responsible people can change the responsible people." },
        { status: 403 }
      );
    }
    if (deptsChanged && !isGlobal) {
      return NextResponse.json(
        { status: "error", message: "Forbidden: Only administrators can change the departments of a project." },
        { status: 403 }
      );
    }

    await prisma.$transaction(async (tx) => {
      await tx.project.update({
        where: { id: existingProject.id },
        data: {
          project_code: project_code || existingProject.project_code,
          project_name: project_name || existingProject.project_name,
          client_name: rel.customer
            ? rel.customer.display
            : client_name !== undefined ? client_name : existingProject.client_name,
          ...(rel.customer !== undefined ? { customer_id: rel.customer ? rel.customer.id : null } : {}),
          ...(rel.parentProjectId !== undefined
            ? { parent_project_id: rel.parentProjectId === existingProject.id ? null : rel.parentProjectId }
            : {}),
          manager_id: rel.managerIds !== undefined ? (rel.managerIds[0] || null) : existingProject.manager_id,
          start_date: start_date !== undefined ? start_date : existingProject.start_date,
          end_date: end_date !== undefined ? end_date : existingProject.end_date,
          status: status !== undefined ? status : existingProject.status,
          priority: priority !== undefined ? priority : existingProject.priority,
          department: rel.departmentCodes !== undefined ? rel.departmentCodes.join(", ") : existingProject.department,
          progress: progress !== undefined ? progress : existingProject.progress,
          project_email_update: project_email_update !== undefined ? project_email_update : existingProject.project_email_update,
          color: color !== undefined ? color : existingProject.color,
          ...(custom_columns !== undefined
            ? { custom_columns: custom_columns === null ? Prisma.JsonNull : (custom_columns as Prisma.InputJsonValue) }
            : {}),
        }
      });
      await syncProjectRelations(tx, existingProject.id, {
        departmentCodes: rel.departmentCodes,
        managerIds: rel.managerIds,
      });
    });
    invalidateProjectAccessCache();

    // สถานะ/progress ของโปรเจกต์ตาม task เสมอ (ยกเว้น On Hold / Cancelled ที่ตั้งเอง)
    // กันฟอร์มที่เปิดค้างไว้ส่งสถานะเก่ามาทับ
    await updateProjectAndParentTasks(existingProject.id);

    invalidateDataCache("projects", "tasks");
    revalidatePath("/projects");

    const projectChanges = changedFields(existingProject as unknown as Record<string, unknown>, {
      project_code: body.project_code, project_name, client_name, start_date, end_date, status, priority, color,
      department: rel.departmentCodes !== undefined ? rel.departmentCodes.join(", ") : undefined,
      manager_id: rel.managerIds !== undefined ? rel.managerIds.join(", ") : undefined,
    }, ["project_code", "project_name", "client_name", "start_date", "end_date", "status", "priority", "color", "department", "manager_id"]);
    if (Object.keys(projectChanges).length) {
      await audit(ctx, {
        action: "UPDATE PROJECT",
        entity_type: "project",
        entity_id: existingProject.id,
        project_id: existingProject.id,
        label: `${existingProject.project_code} - ${project_name || existingProject.project_name}`,
        details: projectChanges,
      });
    }

    return NextResponse.json({ status: "success", message: "Project updated successfully" });
  } catch (error: unknown) {
    const err = error as Error;
    console.error("API error updating project:", err);
    if (uniqueViolationField(error)?.includes("project_code")) {
      return NextResponse.json({ status: "error", message: "Project Code already exists. Please use a unique code." }, { status: 409 });
    }
    return NextResponse.json({ status: "error", message: safeErrorMessage(err, "Failed to update project") }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });

    const resolvedParams = await params;
    const projectId = resolvedParams.id;

    const existingProject = await prisma.project.findFirst({
      where: {
        OR: [
          { id: projectId },
          { project_code: projectId }
        ]
      }
    });
    
    if (!existingProject) {
      return NextResponse.json({ status: "error", message: "Project not found" }, { status: 404 });
    }

    const projectName = existingProject.project_name || "Unknown Project";

    // ลบถาวร (ลบ task / issue / comment ของโปรเจกต์ไปด้วย) ได้เฉพาะแอดมิน
    // ผู้ใช้อื่นให้เปลี่ยนสถานะโปรเจกต์เป็น Cancel แทน เพื่อให้ตรวจย้อนหลังได้
    if (!isAdminRole(ctx.role_system)) {
      return NextResponse.json(
        { status: "error", message: "ลบโปรเจกต์ได้เฉพาะผู้ดูแลระบบ หากไม่ใช้แล้วให้เปลี่ยนสถานะเป็น Cancel" },
        { status: 403 }
      );
    }

    // เก็บจำนวนข้อมูลที่จะหายไปไว้ใน log ก่อนลบ
    const [taskCount, issueCount, planCount] = await Promise.all([
      prisma.task.count({ where: { project_id: { in: [existingProject.id, existingProject.project_code] } } }),
      prisma.projectIssue.count({ where: { project_id: existingProject.id } }),
      prisma.plan.count({ where: { project_id: existingProject.id } }),
    ]);

    // Delete Project (this will cascade delete Tasks because of onDelete: Cascade in schema)
    await prisma.project.delete({
      where: { id: existingProject.id }
    });
    // ผู้จัดการ/แผนกของโปรเจกต์นี้หายไป — ล้าง cache สิทธิ์
    invalidateProjectAccessCache();

    await audit(ctx, {
      action: "DELETE PROJECT",
      entity_type: "project",
      entity_id: existingProject.id,
      project_id: existingProject.id,
      label: `${existingProject.project_code} · ${projectName}`,
      details: {
        project_code: existingProject.project_code,
        project_name: projectName,
        status: existingProject.status,
        customer_id: existingProject.customer_id,
        start_date: existingProject.start_date,
        end_date: existingProject.end_date,
        deleted_tasks: taskCount,
        deleted_issues: issueCount,
        unlinked_plans: planCount,
      },
    });

    invalidateDataCache("projects", "tasks");
    revalidatePath("/projects");
    revalidatePath("/tasks");

    return NextResponse.json({ status: "success", message: "Project and associated tasks deleted successfully" });
  } catch (error: unknown) {
    const err = error as Error;
    console.error("API error deleting project:", err);
    return NextResponse.json({ status: "error", message: safeErrorMessage(err, "Failed to delete project") }, { status: 500 });
  }
}
