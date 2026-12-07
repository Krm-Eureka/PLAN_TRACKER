import { NextResponse } from "next/server";
import { canViewAuditTrail, getSessionContext, getRolePermissions, isActiveContext, type SessionContext } from "@/lib/permissions";

export const SCOPES = ["GLOBAL", "DEPT", "OWNED", "NONE"] as const;
export type Scope = (typeof SCOPES)[number];

export function toScope(v: unknown): Scope | null {
  const s = String(v ?? "").trim().toUpperCase();
  return (SCOPES as readonly string[]).includes(s) ? (s as Scope) : null;
}

/** ผ่านเมื่อผู้ใช้มีสิทธิ์จัดการผู้ใช้ระดับทั้งองค์กร */
export async function requireUserAdmin(): Promise<{ ctx: SessionContext } | { error: NextResponse }> {
  const ctx = await getSessionContext();
  if (!ctx) return { error: NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 }) };
  const perms = await getRolePermissions(ctx);
  if (perms.userManageScope !== "GLOBAL") {
    return { error: NextResponse.json({ status: "error", message: "Forbidden" }, { status: 403 }) };
  }
  return { ctx };
}

/** ผ่านเมื่อดู Audit Trail ทั้งระบบได้ (แอดมิน หรือ view_scope = GLOBAL) */
export async function requireAuditViewer(): Promise<{ ctx: SessionContext } | { error: NextResponse }> {
  const ctx = await getSessionContext();
  if (!ctx) return { error: NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 }) };
  if (!(await canViewAuditTrail(ctx))) {
    return { error: NextResponse.json({ status: "error", message: "Forbidden" }, { status: 403 }) };
  }
  return { ctx };
}

/**
 * ใช้ต่อจาก getSessionContext() ใน route: ไม่มี session → 401, บัญชีไม่ active (pending / ไม่มีในระบบ / role ถูกลด) → 403
 * proxy กันบัญชี pending ไว้ชั้นหนึ่งแล้วแต่ข้อมูลใน JWT อาจช้าได้ถึง 5 นาที — ชั้นนี้อ่านจาก DB
 */
export function denyInactive(ctx: SessionContext | null | undefined): NextResponse | null {
  if (!ctx) return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
  if (!isActiveContext(ctx)) return NextResponse.json({ status: "error", message: "Forbidden" }, { status: 403 });
  return null;
}
