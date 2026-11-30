import { NextResponse } from "next/server";
import { getSessionContext, getRolePermissions, type SessionContext } from "@/lib/permissions";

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
