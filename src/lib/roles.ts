/**
 * ชื่อ role ที่ถือว่าเป็นผู้ดูแลระบบ (เทียบแบบตรงตัว ไม่สนตัวพิมพ์/ช่องว่าง/ขีด)
 * อย่าใช้ .includes("admin") เพราะ role อย่าง "Dept Admin Viewer" จะได้สิทธิ์ admin ไปด้วย
 * ใช้ได้ทั้งฝั่ง server และ client
 */
const ADMIN_ROLES = new Set(["admin", "superadmin"]);

export function normalizeRole(role?: string | null): string {
  return String(role ?? "").toLowerCase().replace(/[\s_-]+/g, "");
}

export function isAdminRole(role?: string | null): boolean {
  return ADMIN_ROLES.has(normalizeRole(role));
}

/** Role given to self-registered accounts until an admin assigns a real role (no permissions). */
export const PENDING_ROLE = "pending";

export function isPendingRole(role?: string | null): boolean {
  return String(role || "").trim().toLowerCase() === PENDING_ROLE;
}

/**
 * บัญชีที่ใช้งานได้จริง: มีแถวใน User (มี id) และไม่ได้อยู่ในสถานะรออนุมัติ
 * บัญชีที่ไม่ผ่านต้องไม่มีสิทธิ์ใด ๆ ทั้งหน้าเว็บและ API
 */
export function isActiveAccount(id?: string | null, role?: string | null): boolean {
  return Boolean(String(id || "").trim()) && !isPendingRole(role);
}

/** claim จาก Google ID token ที่ใช้ตรวจตอน sign in */
export type GoogleProfileClaims = {
  email?: string | null;
  email_verified?: boolean | string | null;
  /** hosted domain: มีเฉพาะบัญชี Google Workspace */
  hd?: string | null;
};

/**
 * อนุญาตให้ sign in เมื่อ (fail closed ทุกกรณีที่ข้อมูลไม่ครบ):
 *  - ตั้ง COMPANY_DOMAIN ไว้ และอีเมลลงท้ายด้วย @COMPANY_DOMAIN
 *  - Google ยืนยันอีเมลแล้ว (email_verified)
 *  - เป็นบัญชี Workspace (มี hd) — กันบัญชี Google ส่วนตัวที่สมัครด้วยอีเมลบริษัท (conflicting account)
 *    ไม่บังคับให้ hd เท่ากับ COMPANY_DOMAIN เพราะถ้าอีเมลเป็นโดเมนรอง hd จะเป็นโดเมนหลักของ Workspace
 */
export function isAllowedGoogleSignIn(
  email: string | null | undefined,
  profile: GoogleProfileClaims | null | undefined,
  companyDomain: string | null | undefined
): boolean {
  const domain = String(companyDomain || "").trim().toLowerCase();
  const mail = String(email || "").trim().toLowerCase();
  if (!domain || !mail.endsWith(`@${domain}`)) return false;
  if (!profile) return false;
  const verified = profile.email_verified === true || profile.email_verified === "true";
  if (!verified) return false;
  if (!String(profile.hd || "").trim()) return false;
  return true;
}
