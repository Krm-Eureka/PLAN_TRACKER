import { safeErrorMessage } from "@/lib/apiError";
import { audit, changedFields } from "@/lib/logger";
import { isAdminRole } from "@/lib/roles";
import { NextRequest, NextResponse } from "next/server";
import { getSessionContext } from "@/lib/permissions";
import { parseJson, userProfilePayload } from "@/lib/validation";
import { authOptions } from "@/app/api/auth/[...nextauth]/route";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { invalidateDataCache } from "@/lib/dataCache";

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getSessionContext();
    if (!session) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });

    const resolvedParams = await params;
    const userId = resolvedParams.id;
    
    // Security check: Only allow users to update their own profile, unless they are admin
    const currentUserId = session?.id;
    const currentUserRole = session?.role_system?.toLowerCase() || '';
    const isSuperUser = isAdminRole(currentUserRole);
    
    if (currentUserId !== userId && !isSuperUser) {
      return NextResponse.json({ status: "error", message: "Forbidden: You can only edit your own profile" }, { status: 403 });
    }

    const parsed = await parseJson(req, userProfilePayload);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;

    const existingUser = await prisma.user.findUnique({
      where: { id: userId }
    });
    
    if (!existingUser) {
      return NextResponse.json({ status: "error", message: "User not found" }, { status: 404 });
    }

    // Permitted fields to update (excluding id, emp_id, and department)
    const { name_th, name_en, nickname, telephone, color } = body;

    await prisma.user.update({
      where: { id: userId },
      data: {
        name_th: name_th !== undefined ? name_th : existingUser.name_th,
        name_en: name_en !== undefined ? name_en : existingUser.name_en,
        nickname: nickname !== undefined ? nickname : existingUser.nickname,
        telephone: telephone !== undefined ? telephone : existingUser.telephone,
        color: color !== undefined ? color : existingUser.color,
      }
    });
    
    invalidateDataCache("users");
    revalidatePath("/(dashboard)");
    revalidatePath("/projects");
    revalidatePath("/tasks");

    const profileChanges = changedFields(existingUser as unknown as Record<string, unknown>, body as Record<string, unknown>, [
      "name_th",
      "name_en",
      "nickname",
      "telephone",
      "color",
    ]);
    if (Object.keys(profileChanges).length) {
      await audit(session, {
        action: "UPDATE PROFILE",
        entity_type: "user",
        entity_id: userId,
        label: existingUser.email,
        details: profileChanges,
      });
    }

    return NextResponse.json({ status: "success", message: "Profile updated successfully" });
  } catch (error: unknown) {
    const err = error as Error;
    console.error("API error updating user:", err);
    return NextResponse.json({ status: "error", message: safeErrorMessage(err, "Failed to update profile") }, { status: 500 });
  }
}
