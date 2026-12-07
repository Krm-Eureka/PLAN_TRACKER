import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getSessionContext, getRolePermissions } from "@/lib/permissions";
import { updateProjectAndParentTasks } from "@/lib/taskUpdater";
import { safeErrorMessage } from "@/lib/apiError";
import { invalidateDataCache } from "@/lib/dataCache";

// คำนวณสถานะ/progress ของทุกโปรเจกต์ใหม่จาก task (ใช้แก้ข้อมูลเก่าที่ไม่ตรง)
// เฉพาะผู้มีสิทธิ์แก้โปรเจกต์ระดับ GLOBAL
export async function POST() {
  try {
    const ctx = await getSessionContext();
    if (!ctx) {
      return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    }
    const perms = await getRolePermissions(ctx);
    if (perms.projectEditScope !== "GLOBAL") {
      return NextResponse.json({ status: "error", message: "Forbidden" }, { status: 403 });
    }

    const before = await prisma.project.findMany({ select: { id: true, status: true } });
    for (const p of before) {
      await updateProjectAndParentTasks(p.id);
    }
    const after = await prisma.project.findMany({
      select: { id: true, project_code: true, status: true },
    });
    const prev = new Map(before.map((p) => [p.id, p.status]));
    const changed = after
      .filter((p) => (prev.get(p.id) || "") !== (p.status || ""))
      .map((p) => ({ project_code: p.project_code, from: prev.get(p.id) || "", to: p.status || "" }));

    invalidateDataCache("projects", "tasks");
    revalidatePath("/projects");
    revalidatePath("/");
    return NextResponse.json({ status: "success", data: { checked: before.length, changed } });
  } catch (error: unknown) {
    console.error("POST /api/projects/resync-status error:", error);
    return NextResponse.json(
      { status: "error", message: safeErrorMessage(error, "Failed to resync project status") },
      { status: 500 }
    );
  }
}
