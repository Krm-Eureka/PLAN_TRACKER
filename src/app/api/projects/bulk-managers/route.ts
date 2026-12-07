import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { safeErrorMessage } from "@/lib/apiError";
import { parseJson, zIdList } from "@/lib/validation";
import { canEditProject, getRolePermissions, getSessionContext, invalidateProjectAccessCache, projectManagerIds } from "@/lib/permissions";
import { audit } from "@/lib/logger";
import { invalidateDataCache } from "@/lib/dataCache";

const payload = z.object({
  projectIds: z.preprocess(
    (v) => (Array.isArray(v) ? [...new Set(v.map((x) => String(x).trim()).filter(Boolean))] : v),
    z.array(z.string().max(100)).min(1, "Select at least one project").max(200, "Select up to 200 projects at a time")
  ),
  managerIds: zIdList.refine((a) => a.length > 0, "Select at least one person"),
  // add = เพิ่มต่อจากคนเดิม, replace = แทนที่ทั้งหมด
  mode: z.enum(["add", "replace"]).default("add"),
});

/** กำหนดผู้รับผิดชอบหลักให้หลายโปรเจกต์พร้อมกัน (เฉพาะโปรเจกต์ที่ผู้ใช้มีสิทธิ์แก้) */
export async function POST(req: NextRequest) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });

    const parsed = await parseJson(req, payload);
    if (!parsed.ok) return parsed.response;
    const { projectIds, managerIds, mode } = parsed.data;

    const users = await prisma.user.findMany({ where: { id: { in: managerIds } }, select: { id: true } });
    const known = new Set(users.map((u) => u.id));
    if (managerIds.some((id) => !known.has(id))) {
      return NextResponse.json({ status: "error", message: "Some selected users were not found" }, { status: 400 });
    }

    const projects = await prisma.project.findMany({
      where: { id: { in: projectIds } },
      select: {
        id: true,
        project_code: true,
        project_name: true,
        manager_id: true,
        department: true,
        managers: { select: { user_id: true } },
        departments: { select: { department_id: true } },
      },
    });

    // กติกาเดียวกับ PUT /api/projects/[id]: เปลี่ยนผู้รับผิดชอบได้เฉพาะสิทธิ์แก้โปรเจกต์ทั้งองค์กร
    // หรือผู้ที่เป็นผู้รับผิดชอบปัจจุบันของโปรเจกต์นั้น (หัวหน้าแผนกที่ไม่ได้เป็นผู้รับผิดชอบเปลี่ยนไม่ได้)
    const isGlobal = (await getRolePermissions(ctx)).projectEditScope === "GLOBAL";

    let updated = 0;
    const skipped: string[] = [];
    for (const p of projects) {
      const current = projectManagerIds(p);
      const mayChangeManagers = isGlobal || (Boolean(ctx.id) && current.includes(ctx.id));
      if (!mayChangeManagers || !(await canEditProject(ctx, p))) {
        skipped.push(p.project_code || p.id);
        continue;
      }
      const next = mode === "replace" ? managerIds : [...new Set([...current, ...managerIds])];
      await prisma.$transaction(async (tx) => {
        await tx.projectManager.deleteMany({ where: { project_id: p.id } });
        await tx.projectManager.createMany({
          data: next.map((user_id) => ({ project_id: p.id, user_id })),
          skipDuplicates: true,
        });
        await tx.project.update({ where: { id: p.id }, data: { manager_id: next[0] || null } });
      });
      updated += 1;
      await audit(ctx, {
        action: "UPDATE PROJECT MANAGERS",
        entity_type: "project",
        entity_id: p.id,
        project_id: p.id,
        label: `${p.project_code} - ${p.project_name}`,
        details: { managers: { from: current, to: next }, mode },
      });
    }
    const missing = projectIds.length - projects.length;

    invalidateProjectAccessCache();
    invalidateDataCache("projects");
    revalidatePath("/projects");
    return NextResponse.json({
      status: "success",
      data: { updated, skipped, missing },
      message:
        `Updated ${updated} project(s)` +
        (skipped.length ? ` · no edit rights on ${skipped.length}` : "") +
        (missing ? ` · ${missing} not found` : ""),
    });
  } catch (error: unknown) {
    console.error("POST /api/projects/bulk-managers error:", error);
    return NextResponse.json(
      { status: "error", message: safeErrorMessage(error, "Failed to update managers") },
      { status: 500 }
    );
  }
}
