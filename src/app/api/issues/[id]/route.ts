import { serializeIssue } from "@/lib/serialize";
import { prisma } from "@/lib/prisma";
import { safeErrorMessage } from "@/lib/apiError";
import { parseJson, issueUpdatePayload } from "@/lib/validation";
import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/permissions";
import { updateProjectIssueStatus, updateProjectIssueDetails } from "@/lib/issueService";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await getSessionContext();
    if (!ctx) {
      return NextResponse.json(
        { status: "error", message: "Unauthorized" },
        { status: 401 }
      );
    }

    const { id } = await context.params;
    const parsed = await parseJson(req, issueUpdatePayload);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    const status = String(body.status || "").trim();
    const hasDetails = (["issue_type", "estimated_delay_days", "task_id"] as const).some((k) => body[k] !== undefined);

    // Issue Type / Estimated Delay / Activity (+ Notes when no status change)
    if (hasDetails || (!status && typeof body.resolution_note === "string")) {
      const res = await updateProjectIssueDetails({
        ctx,
        issueIdOrCode: id,
        issueType: body.issue_type,
        estimatedDelayDays: body.estimated_delay_days,
        taskId: body.task_id,
        resolutionNote: !status && typeof body.resolution_note === "string" ? body.resolution_note : undefined,
      });
      if (!res.ok) {
        return NextResponse.json({ status: "error", message: res.message }, { status: res.status });
      }
    }

    if (status) {
      const result = await updateProjectIssueStatus({
        ctx,
        issueIdOrCode: id,
        newStatus: status,
        resolutionNote: typeof body.resolution_note === "string" ? body.resolution_note : undefined,
      });
      if (!result.ok) {
        return NextResponse.json({ status: "error", message: result.message }, { status: result.status });
      }
    }

    const issue = await prisma.projectIssue.findFirst({
      where: { OR: [{ id }, { issue_code: { equals: id, mode: "insensitive" } }] },
      include: { task: { select: { id: true, task_name: true } } },
    });
    if (issue) {
      revalidatePath("/issues");
      revalidatePath(`/projects/${issue.project_id}`);
    }
    return NextResponse.json({ status: "success", data: issue ? serializeIssue(issue as Record<string, unknown>) : null });
  } catch (error: unknown) {
    console.error("PATCH /api/issues/[id] error:", error);
    return NextResponse.json(
      {
        status: "error",
        message: safeErrorMessage(error, "Failed to update issue"),
      },
      { status: 500 }
    );
  }
}
