import { safeErrorMessage } from "@/lib/apiError";
import { NextRequest, NextResponse } from "next/server";
import { revalidatePath, revalidateTag } from "next/cache";
import { getSessionContext, canEditProject, filterProjectsByDepartment, getRolePermissions } from "@/lib/permissions";
import { logActivity } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { normalizeNewProjectCode } from "@/utils/projectCode";
import { updateProjectAndParentTasks } from "@/lib/taskUpdater";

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
    const body = await req.json();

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
    
    const { project_code: rawProjectCode, project_name, client_name, manager_id, start_date, end_date, status, priority, department, project_email_update, color, progress, custom_columns } = body;
    
    // เปลี่ยนรหัสได้ แต่รหัสใหม่ต้องเป็นรูปแบบ ปี+ประเภท+เลขที่ (รหัสเดิมที่ไม่ตรงรูปแบบ ถ้าไม่แก้ก็คงไว้ได้)
    let project_code: string | undefined = rawProjectCode || undefined;
    if (rawProjectCode && normalizeProjectCode(rawProjectCode) !== normalizeProjectCode(existingProject.project_code || "")) {
      const normalized = normalizeNewProjectCode(String(rawProjectCode));
      if (!normalized) {
        return NextResponse.json(
          { status: "error", message: "รหัสโปรเจกต์ต้องเป็น ปี 2 หลัก + ประเภท (ตัวอักษร) + เลขที่ เช่น 26M030" },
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

    // undefined = ไม่ได้ส่งมา → คงค่าเดิม (เดิมจะถูกล้างเป็น "" เสมอ)
    const deptString = department === undefined
      ? undefined
      : Array.isArray(department) ? department.join(", ") : (department || "");

    // เปลี่ยนผู้จัดการ/แผนกได้เฉพาะผู้มีสิทธิ์ GLOBAL — กันการย้ายโปรเจกต์หรือตั้งตัวเองเป็น manager เพื่อเพิ่มสิทธิ์
    const normDepts = (v: unknown) =>
      String(v ?? "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean).sort().join(",");
    const managerChanged = manager_id !== undefined && String(manager_id || "") !== String(existingProject.manager_id || "");
    // อนุญาตให้กำหนดแผนกครั้งแรก (เดิมว่าง) ได้ เพราะฟอร์มเติมแผนกของผู้แก้ไขให้อัตโนมัติ
    const deptChanged = deptString !== undefined
      && normDepts(existingProject.department) !== ""
      && normDepts(deptString) !== normDepts(existingProject.department);
    if (managerChanged || deptChanged) {
      const perms = await getRolePermissions(ctx);
      if (perms.projectEditScope !== "GLOBAL") {
        return NextResponse.json(
          { status: "error", message: "Forbidden: Only administrators can change the responsible person or department of a project." },
          { status: 403 }
        );
      }
    }

    await prisma.project.update({
      where: { id: existingProject.id },
      data: {
        project_code: project_code || existingProject.project_code,
        project_name: project_name || existingProject.project_name,
        client_name: client_name !== undefined ? client_name : existingProject.client_name,
        manager_id: manager_id !== undefined ? manager_id : existingProject.manager_id,
        start_date: start_date !== undefined ? start_date : existingProject.start_date,
        end_date: end_date !== undefined ? end_date : existingProject.end_date,
        status: status !== undefined ? status : existingProject.status,
        priority: priority !== undefined ? priority : existingProject.priority,
        department: deptString !== undefined ? deptString : existingProject.department,
        progress: progress !== undefined ? progress : existingProject.progress,
        project_email_update: project_email_update !== undefined ? project_email_update : existingProject.project_email_update,
        color: color !== undefined ? color : existingProject.color,
        custom_columns: custom_columns !== undefined ? custom_columns : existingProject.custom_columns
      }
    });

    // สถานะ/progress ของโปรเจกต์ตาม task เสมอ (ยกเว้น On Hold / Cancelled ที่ตั้งเอง)
    // กันฟอร์มที่เปิดค้างไว้ส่งสถานะเก่ามาทับ
    await updateProjectAndParentTasks(existingProject.id);

    revalidatePath("/projects");

    return NextResponse.json({ status: "success", message: "Project updated successfully" });
  } catch (error: unknown) {
    const err = error as Error;
    console.error("API error updating project:", err);
    return NextResponse.json({ status: "error", message: safeErrorMessage(err, "Failed to update project") }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });

    const resolvedParams = await params;
    const projectId = resolvedParams.id;
    const email = ctx.email || "";
    const name = ctx.name_en || ctx.name_th || "Unknown";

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

    if (!(await canEditProject(ctx, existingProject))) {
      return NextResponse.json({ status: "error", message: "Forbidden: You do not have permission to delete this project." }, { status: 403 });
    }

    // Delete Project (this will cascade delete Tasks because of onDelete: Cascade in schema)
    await prisma.project.delete({
      where: { id: existingProject.id }
    });

    // Write to Logs
    await logActivity(ctx.token, {
      action: "DELETE PROJECT",
      project_id: existingProject.id,
      project_name: projectName,
      user_name: name,
      user_email: email
    });

    revalidatePath("/projects");
    revalidatePath("/tasks");

    return NextResponse.json({ status: "success", message: "Project and associated tasks deleted successfully" });
  } catch (error: unknown) {
    const err = error as Error;
    console.error("API error deleting project:", err);
    return NextResponse.json({ status: "error", message: safeErrorMessage(err, "Failed to delete project") }, { status: 500 });
  }
}
