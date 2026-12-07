import { safeErrorMessage } from "@/lib/apiError";
import { NextResponse } from 'next/server';
import { getRolePermissions, getSessionContext } from "@/lib/permissions";
import { prisma } from '@/lib/prisma';
import { PUBLIC_USER_SELECT } from "@/lib/publicUser";
import { denyInactive } from "@/lib/adminGuard";


export async function GET() {
  try {
    const ctx = await getSessionContext();
    const denied = denyInactive(ctx);
    if (denied) return denied;
    if (!ctx) {
      return NextResponse.json({ status: 'error', message: 'Unauthorized' }, { status: 401 });
    }

    const orderBy = { created_at: 'desc' as const };

    // ผู้ดูแลผู้ใช้ทั้งองค์กรเห็นข้อมูลครบ
    if ((await getRolePermissions(ctx)).userManageScope === "GLOBAL") {
      const users = await prisma.user.findMany({ orderBy });
      return NextResponse.json({ status: 'success', data: users });
    }

    // คนทั่วไป: ข้อมูลพื้นฐานของทุกคน + ข้อมูลครบเฉพาะของตัวเอง (Header ใช้แสดงโปรไฟล์)
    const [users, me] = await Promise.all([
      prisma.user.findMany({ orderBy, select: PUBLIC_USER_SELECT }),
      ctx.id ? prisma.user.findUnique({ where: { id: ctx.id } }) : Promise.resolve(null),
    ]);
    const data = me ? users.map((u) => (u.id === me.id ? me : u)) : users;
    return NextResponse.json({ status: 'success', data });

  } catch (error: unknown) {
    const err = error as Error;
    console.error("Backend API Error (Users):", err);
    return NextResponse.json({ status: 'error', message: safeErrorMessage(err) }, { status: 500 });
  }
}
