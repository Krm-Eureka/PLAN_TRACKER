import { safeErrorMessage } from "@/lib/apiError";
import { serializeIssue } from "@/lib/serialize";
import { parseJson, issueCreatePayload } from "@/lib/validation";
import { pageMeta, parsePaging } from "@/lib/paging";
import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getSessionContext, getProjectAccess } from "@/lib/permissions";
import { createProjectIssue, normalizeIssueSeverity } from "@/lib/issueService";
import { denyInactive } from "@/lib/adminGuard";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const ctx = await getSessionContext();
    const denied = denyInactive(ctx);
    if (denied) return denied;
    if (!ctx) {
      return NextResponse.json(
        { status: "error", message: "Unauthorized" },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(req.url);
    const projectId = searchParams.get("projectId")?.trim() || "";
    const statusFilter = searchParams.get("status")?.trim() || "";
    const paging = parsePaging(searchParams, { defaultLimit: 100, maxLimit: 500 });

    // เห็น issue ของโปรเจกต์ที่ตัวเองเข้าถึงได้ + issue ที่ตัวเองแจ้ง (แม้เป็นโปรเจกต์แผนกอื่น)
    const access = await getProjectAccess(ctx);
    const mine = ctx.id ? { reported_by_id: ctx.id } : null;
    const scope = access.all
      ? {}
      : {
          OR: [
            { project_id: { in: [...access.ids] } },
            ...(mine ? [mine] : []),
          ],
        };

    const where = {
      AND: [
        scope,
        projectId ? { project_id: projectId } : {},
        statusFilter && statusFilter !== "ALL" ? { status: statusFilter } : {},
      ],
    };
    const [total, issues] = await Promise.all([
      prisma.projectIssue.count({ where }),
      prisma.projectIssue.findMany({
      where,
      skip: paging.skip,
      take: paging.limit,
      include: {
        project: {
          select: {
            id: true,
            project_code: true,
            project_name: true,
            department: true,
          },
        },
        reported_by: {
          select: {
            id: true,
            name_th: true,
            name_en: true,
            email: true,
          },
        },
      },
      orderBy: [{ created_at: "desc" }, { id: "desc" }],
      }),
    ]);

    return NextResponse.json({
      status: "success",
      data: issues.map((i) => serializeIssue(i as Record<string, unknown>)),
      meta: pageMeta(total, paging),
    });
  } catch (error: unknown) {
    console.error("GET /api/issues error:", error);
    return NextResponse.json(
      {
        status: "error",
        message: safeErrorMessage(error, "Failed to fetch issues"),
      },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await getSessionContext();
    const denied = denyInactive(ctx);
    if (denied) return denied;
    if (!ctx) {
      return NextResponse.json(
        { status: "error", message: "Unauthorized" },
        { status: 401 }
      );
    }

    const parsed = await parseJson(req, issueCreatePayload);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    const projectId = String(body.project_id || body.project_code || "").trim();
    const description = String(body.description || "").trim();

    if (!projectId || !description) {
      return NextResponse.json(
        { status: "error", message: "project_id and description are required" },
        { status: 400 }
      );
    }

    const result = await createProjectIssue({
      ctx,
      projectIdOrCode: projectId,
      description,
      source: "WEB",
      severity: normalizeIssueSeverity(body.severity),
      issueType: body.issue_type ?? null,
      estimatedDelayDays: body.estimated_delay_days ?? null,
      taskId: body.task_id ?? null,
    });

    if (!result.ok) {
      return NextResponse.json(
        { status: "error", message: result.message },
        { status: result.status, headers: result.status === 429 ? { "Retry-After": String(result.retry_after_sec) } : undefined }
      );
    }

    revalidatePath("/issues");
    revalidatePath(`/projects/${result.issue.project_id}`);

    return NextResponse.json(
      { status: "success", data: result.issue },
      { status: 201 }
    );
  } catch (error: unknown) {
    console.error("POST /api/issues error:", error);
    return NextResponse.json(
      {
        status: "error",
        message: safeErrorMessage(error, "Failed to create issue"),
      },
      { status: 500 }
    );
  }
}
