import { safeErrorMessage } from "@/lib/apiError";
import { NextRequest, NextResponse } from "next/server";
import { filterProjectsByDepartment, filterByDepartment, getSessionContext } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { enforceRateLimit } from "@/lib/rateLimitGuard";

export async function GET(req: NextRequest) {
  try {
    const ctx = await getSessionContext();
    
    if (!ctx) {
      return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const query = (searchParams.get("q") || "").toLowerCase().trim();

    if (!query) {
      return NextResponse.json({ status: "success", data: { projects: [], tasks: [] } });
    }
    const limited = await enforceRateLimit("search", ctx.id);
    if (limited) return limited;

    // ค้นในฐานข้อมูลโดยตรง ดึงมาแค่ไม่กี่แถว (ไม่โหลดทุกโปรเจกต์/ทุก task ทุกครั้งที่พิมพ์)
    const like = { contains: query, mode: "insensitive" as const };
    const [projectsData, tasksData] = await Promise.all([
      prisma.project.findMany({
        where: { OR: [{ project_name: like }, { project_code: like }, { client_name: like }, { status: like }] },
        orderBy: { created_at: "desc" },
        take: 30,
      }),
      prisma.task.findMany({
        where: { OR: [{ task_name: like }, { description: like }, { status: like }] },
        orderBy: { created_at: "desc" },
        take: 60,
      }),
    ]);

    // Apply permissions แล้วตัดเหลือ 5 รายการ
    const matchedProjects = (await filterProjectsByDepartment(ctx, projectsData)).slice(0, 5);
    const matchedTasks = (await filterByDepartment(ctx, tasksData, (t: any) => t.assignee_id || t.assignee_name || "")).slice(0, 5);

    return NextResponse.json({ 
      status: "success", 
      data: { 
        projects: matchedProjects,
        tasks: matchedTasks
      } 
    });
  } catch (error: unknown) {
    const err = error as Error;
    console.error("API error searching:", err);
    return NextResponse.json(
      { status: "error", message: safeErrorMessage(err, "Failed to search") },
      { status: 500 }
    );
  }
}
