import crypto from "crypto";
import { prisma } from "@/lib/prisma";

/**
 * เก็บ Google refresh token ไว้ใน DB แบบเข้ารหัส (AES-256-GCM)
 * เพื่อให้ผู้ใช้ "ขอสิทธิ์ Google" แค่ครั้งแรก — login ครั้งต่อไปไม่ต้องกดยอมรับสิทธิ์อีก
 * key แยกจาก NEXTAUTH_SECRET ด้วย label เฉพาะ (หรือกำหนด GOOGLE_TOKEN_ENC_KEY เอง)
 */
function key(): Buffer | null {
  const base = process.env.GOOGLE_TOKEN_ENC_KEY?.trim() || process.env.NEXTAUTH_SECRET?.trim();
  if (!base) return null;
  return crypto.createHmac("sha256", base).update("project-tracker:google-refresh-token:v1").digest();
}

export function encryptToken(plain: string, k = key()): string | null {
  if (!k) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", k, iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64url"), tag.toString("base64url"), enc.toString("base64url")].join(".");
}

export function decryptToken(blob: string, k = key()): string | null {
  if (!k) return null;
  try {
    const [v, iv, tag, enc] = blob.split(".");
    if (v !== "v1" || !iv || !tag || !enc) return null;
    const decipher = crypto.createDecipheriv("aes-256-gcm", k, Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(enc, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export async function saveGoogleRefreshToken(email: string, refreshToken: string, scope?: string | null) {
  const enc = encryptToken(refreshToken);
  if (!enc || !email) return;
  const user_email = email.toLowerCase();
  await prisma.googleCredential.upsert({
    where: { user_email },
    create: { user_email, refresh_token_enc: enc, scope: scope || null },
    update: { refresh_token_enc: enc, scope: scope || null },
  });
}

export async function loadGoogleRefreshToken(email: string): Promise<string | null> {
  if (!email) return null;
  const row = await prisma.googleCredential.findUnique({ where: { user_email: email.toLowerCase() } });
  return row ? decryptToken(row.refresh_token_enc) : null;
}

/** ลบเมื่อ Google แจ้งว่า token ใช้ไม่ได้แล้ว (ผู้ใช้ถอนสิทธิ์) */
export async function deleteGoogleRefreshToken(email: string) {
  if (!email) return;
  await prisma.googleCredential.deleteMany({ where: { user_email: email.toLowerCase() } });
}
