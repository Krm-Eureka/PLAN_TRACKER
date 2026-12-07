import { safeErrorMessage } from "@/lib/apiError";
import { NextRequest, NextResponse } from "next/server";
import { getSessionContext } from "@/lib/permissions";
import { authOptions } from "@/app/api/auth/[...nextauth]/route";
import { prisma } from "@/lib/prisma";
import { notificationReadPayload, parseJson } from "@/lib/validation";

// Fetch notifications for the current user
export async function GET(req: NextRequest) {
  try {
    const session = await getSessionContext();
    const user_id = session?.id;

    if (!user_id) {
      return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    }

    const now = new Date();
    const TWENTY_EIGHT_HOURS = 28 * 60 * 60 * 1000;
    const cutoffDate = new Date(now.getTime() - TWENTY_EIGHT_HOURS);

    // Fetch notifications:
    // - Unread notifications for this user
    // - OR read notifications for this user created within the last 28 hours
    const notifications = await prisma.notification.findMany({
      where: {
        user_id,
        OR: [
          { is_read: false },
          { 
            is_read: true,
            created_at: { gte: cutoffDate }
          }
        ]
      },
      orderBy: { created_at: 'desc' },
      take: 100, // dropdown แสดงไม่เกินนี้อยู่แล้ว
    });

    return NextResponse.json({ status: "success", data: notifications });
  } catch (error: unknown) {
    const err = error as Error;
    console.error("API error fetching notifications:", err);
    return NextResponse.json(
      { status: "error", message: safeErrorMessage(err, "Failed to fetch notifications") },
      { status: 500 }
    );
  }
}

// Mark a notification as read (or all as read)
export async function PUT(req: NextRequest) {
  try {
    const session = await getSessionContext();
    const user_id = session?.id;

    if (!user_id) {
      return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    }

    const parsed = await parseJson(req, notificationReadPayload);
    if (!parsed.ok) return parsed.response;
    const { notification_id, mark_all } = parsed.data;

    if (mark_all) {
      // Mark all as read for this user
      await prisma.notification.updateMany({
        where: { user_id, is_read: false },
        data: { is_read: true }
      });
    } else if (notification_id) {
      // Mark a specific notification as read
      await prisma.notification.updateMany({
        where: { id: notification_id, user_id },
        data: { is_read: true }
      });
    }

    return NextResponse.json({ status: "success", message: "Updated notifications" });
  } catch (error: unknown) {
    const err = error as Error;
    console.error("API error updating notifications:", err);
    return NextResponse.json(
      { status: "error", message: safeErrorMessage(err, "Failed to update notifications") },
      { status: 500 }
    );
  }
}

// POST (สร้างแจ้งเตือนให้ผู้อื่น) ถูกลบออก: ไม่มีหน้าจอใช้ และเปิดให้ปลอมข้อความถึงใครก็ได้
// แจ้งเตือนสร้างจากฝั่ง server ใน route ที่เกี่ยวข้องเท่านั้น
