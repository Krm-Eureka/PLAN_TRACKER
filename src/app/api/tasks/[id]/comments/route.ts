import { safeErrorMessage } from "@/lib/apiError";
import { NextRequest, NextResponse } from "next/server";
import { getSessionContext, canViewTask, sessionContextForUser } from "@/lib/permissions";
import { enforceRateLimit } from "@/lib/rateLimitGuard";
import { authOptions } from "@/app/api/auth/[...nextauth]/route";
import { prisma } from "@/lib/prisma";
import { commentPayload, parseJson } from "@/lib/validation";

type RouteCtx = { params: Promise<{ id: string }> };

// GET comments for a task
export async function GET(
  req: NextRequest,
  { params }: RouteCtx
) {
  try {
    const session = await getSessionContext();
    if (!session || !session.id) {
      return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;
    if (!(await canViewTask(session, id))) {
      return NextResponse.json({ status: "error", message: "Task not found" }, { status: 404 });
    }

    const comments = await prisma.taskComment.findMany({
      where: { task_id: id },
      include: {
        user: {
          select: { name_th: true, name_en: true, email: true, color: true }
        }
      },
      orderBy: { created_at: 'asc' }
    });

    return NextResponse.json({ status: "success", data: comments });
  } catch (error: unknown) {
    return NextResponse.json({ status: "error", message: safeErrorMessage(error) }, { status: 500 });
  }
}

// POST a new comment
export async function POST(
  req: NextRequest,
  { params }: RouteCtx
) {
  try {
    const session = await getSessionContext();
    const user_id = session?.id;
    if (!user_id) {
      return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    }

    const { id: task_id } = await params;
    const parsed = await parseJson(req, commentPayload);
    if (!parsed.ok) return parsed.response;
    const { content, mentions } = parsed.data;

    if (!session || !(await canViewTask(session, task_id))) {
      return NextResponse.json({ status: "error", message: "Task not found" }, { status: 404 });
    }
    const limited = await enforceRateLimit("task_comment", user_id);
    if (limited) return limited;

    // mention ได้เฉพาะผู้ใช้ที่มีอยู่จริง ไม่เกิน 20 คน (zod ตัดซ้ำ/จำกัดจำนวนแล้ว)
    const requestedMentions: string[] = mentions ?? [];
    // แจ้งเตือนเฉพาะคนที่มีสิทธิ์เห็น task นี้ (ข้อความตัวอย่างในแจ้งเตือนต้องไม่รั่วไปแผนกอื่น)
    const mentionedUsers = requestedMentions.length
      ? await prisma.user.findMany({
          where: { id: { in: requestedMentions } },
          select: { id: true, email: true, name_en: true, name_th: true, department_id: true, role_system: true },
        })
      : [];
    const validMentionIds: string[] = [];
    for (const u of mentionedUsers) {
      if (await canViewTask(sessionContextForUser(u), task_id)) validMentionIds.push(u.id);
    }

    const comment = await prisma.taskComment.create({
      data: {
        task_id,
        user_id,
        content,
        mentions: validMentionIds
      },
      include: {
        user: {
          select: { name_th: true, name_en: true, email: true, color: true }
        }
      }
    });

    // Handle mentions (optional integration for Phase 1 notifications)
    {
      for (const mentionId of validMentionIds) {
        if (mentionId === user_id) continue;
        await prisma.notification.create({
          data: {
            id: crypto.randomUUID(),
            user_id: mentionId,
            title: `You were mentioned in a task`,
            message: content.length > 50 ? content.substring(0, 50) + "..." : content,
            type: "mention",
            related_task_id: task_id,
            is_read: false
          }
        });
      }
    }

    return NextResponse.json({ status: "success", data: comment });
  } catch (error: unknown) {
    return NextResponse.json({ status: "error", message: safeErrorMessage(error) }, { status: 500 });
  }
}
