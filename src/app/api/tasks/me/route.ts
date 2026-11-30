import { safeErrorMessage } from "@/lib/apiError";
import { serializeTask } from "@/lib/serialize";
import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/permissions";
import { authOptions } from "@/app/api/auth/[...nextauth]/route";
import { prisma } from "@/lib/prisma";

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const session = await getSessionContext();
    const user_id = session?.id;
    if (!user_id) {
      return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    }

    // Since assignee_id is a comma-separated string of UUIDs, 
    // we can safely use 'contains' because UUIDs are unique and won't substring-match incorrectly.
    const tasks = await prisma.task.findMany({
      where: {
        assignee_id: {
          contains: user_id
        }
      },
      include: {
        project: { select: { project_code: true, project_name: true } },
      },
      orderBy: { created_at: "desc" },
      take: 1000,
    });

    const myTasks = tasks.map(t => {
      let project_code = "";
      if (t.project) {
        const pCode = t.project.project_code && t.project.project_code !== "NONE" ? `${t.project.project_code} - ` : "";
        project_code = `${pCode}${t.project.project_name}`;
      }

      return {
        ...t,
        project_code
      };
    });

    const data = myTasks.map((t) => serializeTask(t as Record<string, unknown>));
    // data = รูปแบบมาตรฐาน; tasks คงไว้ให้หน้าเว็บเดิม
    return NextResponse.json({ status: "success", data, tasks: data });
  } catch (error: unknown) {
    const err = error as Error;
    console.error("GET /api/tasks/me error:", err);
    return NextResponse.json(
      { status: "error", message: safeErrorMessage(err, "Failed to fetch tasks") },
      { status: 500 }
    );
  }
}
