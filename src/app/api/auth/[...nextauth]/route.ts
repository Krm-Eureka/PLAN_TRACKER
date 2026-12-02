import { audit } from "@/lib/logger";
import NextAuth, { NextAuthOptions } from "next-auth";
import type { JWT } from "next-auth/jwt";
import GoogleProvider from "next-auth/providers/google";
import axios from "axios";
import { prisma } from "@/lib/prisma";
import { PENDING_ROLE, isAllowedGoogleSignIn, type GoogleProfileClaims } from "@/lib/roles";
import {
  saveGoogleRefreshToken,
  loadGoogleRefreshToken,
  deleteGoogleRefreshToken,
} from "@/lib/googleCredential";

const PROFILE_REFRESH_MS = 5 * 60 * 1000;
/** อายุ session: หมดอายุ 12 ชั่วโมงหลัง login (ไม่ต่ออายุอัตโนมัติ) */
const SESSION_MAX_MS = 12 * 60 * 60 * 1000;

async function refreshAccessToken(token: JWT): Promise<JWT> {
  // ไม่มี refresh token ใน session (login โดยไม่ผ่านหน้าขอสิทธิ์) → ใช้ตัวที่เก็บไว้ใน DB
  if (!token.refreshToken && token.email) {
    token.refreshToken = (await loadGoogleRefreshToken(token.email).catch(() => null)) || undefined;
  }
  if (!token.refreshToken) {
    // ยังใช้เว็บได้ตามปกติ เฉพาะฟีเจอร์ Google (ปฏิทิน/อีเมล) ที่ต้องอนุญาตใหม่
    return { ...token, error: "GoogleReconnectRequired" };
  }
  try {
    const url = "https://oauth2.googleapis.com/token";
    const response = await axios.post(
      url,
      new URLSearchParams({
        client_id: process.env.GOOGLE_CLIENT_ID || "",
        client_secret: process.env.GOOGLE_CLIENT_SECRET || "",
        grant_type: "refresh_token",
        refresh_token: token.refreshToken as string,
      }).toString(),
      {
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        timeout: 10_000,
        validateStatus: () => true,
      }
    );

    const refreshedTokens = response.data;
    if (response.status < 200 || response.status >= 300) {
      // invalid_grant = ผู้ใช้ถอนสิทธิ์/token หมดอายุ → ลบตัวที่เก็บไว้ ให้กดอนุญาตใหม่
      if (refreshedTokens?.error === "invalid_grant" && token.email) {
        await deleteGoogleRefreshToken(token.email).catch(() => undefined);
      }
      throw refreshedTokens;
    }
    if (refreshedTokens.refresh_token && token.email) {
      await saveGoogleRefreshToken(token.email, refreshedTokens.refresh_token).catch(() => undefined);
    }

    return {
      ...token,
      accessToken: refreshedTokens.access_token,
      accessTokenExpires: Date.now() + refreshedTokens.expires_in * 1000,
      refreshToken: refreshedTokens.refresh_token ?? token.refreshToken, // Fall back to old refresh token
      error: undefined,
    };
  } catch (error) {
    console.error("RefreshAccessTokenError", error);
    // ไม่บังคับออกจากระบบ — แค่ฟีเจอร์ Google ต้องอนุญาตใหม่
    return { ...token, refreshToken: undefined, error: "GoogleReconnectRequired" };
  }
}

export const authOptions: NextAuthOptions = {
  providers: [
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID || "",
      clientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
      authorization: {
        params: {
          // ไม่บังคับหน้าขอสิทธิ์ทุกครั้ง: Google ถามเฉพาะครั้งแรก (หรือเมื่อมีสิทธิ์ใหม่)
          // ถ้าต้องขอใหม่ เว็บจะเรียก signIn("google", ..., { prompt: "consent" }) เอง
          access_type: "offline",
          include_granted_scopes: "true",
          response_type: "code",
          scope: [
            "openid",
            "email",
            "profile",
            "https://www.googleapis.com/auth/calendar.readonly",
            "https://www.googleapis.com/auth/chat.spaces.readonly",
            "https://www.googleapis.com/auth/chat.spaces.create",
            "https://www.googleapis.com/auth/chat.memberships.readonly",
            "https://www.googleapis.com/auth/chat.messages",
            "https://www.googleapis.com/auth/gmail.readonly",
            "https://www.googleapis.com/auth/gmail.send",
            "https://www.googleapis.com/auth/directory.readonly"
          ].join(" ")
        }
      }
    }),
  ],
  callbacks: {
    async signIn({ user, profile }) {
      return isAllowedGoogleSignIn(
        user.email,
        profile as GoogleProfileClaims | undefined,
        process.env.COMPANY_DOMAIN
      );
    },
    async jwt({ token, account }) {
      // นับอายุจากเวลา login (token เก่าที่ยังไม่มีเวลา login เริ่มนับจากตอนนี้)
      if (account || !token.loginAt) token.loginAt = Date.now();
      if (Date.now() - (token.loginAt as number) > SESSION_MAX_MS) {
        return { ...token, error: "SessionExpired" };
      }

      if (account) {
        token.accessToken = account.access_token;
        token.accessTokenExpires = account.expires_at ? account.expires_at * 1000 : Date.now() + 3600 * 1000;
        token.error = undefined;
        if (account.refresh_token && token.email) {
          // ได้ refresh token (ครั้งแรกที่ให้สิทธิ์) → เก็บแบบเข้ารหัสไว้ใช้ครั้งต่อไป
          token.refreshToken = account.refresh_token;
          await saveGoogleRefreshToken(token.email, account.refresh_token, account.scope).catch((e) =>
            console.error("saveGoogleRefreshToken failed:", e)
          );
        } else if (token.email) {
          token.refreshToken = (await loadGoogleRefreshToken(token.email).catch(() => null)) || undefined;
          if (!token.refreshToken) token.error = "GoogleReconnectRequired";
        }
      }

      // อ่าน role/โปรไฟล์จาก DB ใหม่ทุก PROFILE_REFRESH_MS
      // เพื่อให้การเปลี่ยน/ลดสิทธิ์มีผลภายในไม่กี่นาที ไม่ต้องรอ login ใหม่ (8 ชม.)
      const profileStale =
        !token.profileFetchedAt || Date.now() - (token.profileFetchedAt as number) > PROFILE_REFRESH_MS;

      if (account || profileStale || !token.emp_id || !token.name_th) {
        try {
          // Use Prisma to find the user by email
          const me = await prisma.user.findUnique({
            where: { email: token.email?.toLowerCase() || "" }
          });
          token.profileFetchedAt = Date.now();

          if (!me) {
            // ไม่มีบัญชีในระบบ (ยังไม่ลงทะเบียน หรือถูกลบออก) → ไม่มีสิทธิ์ใด ๆ จนกว่าแอดมินจะเพิ่ม
            // ต้องล้าง id เดิมด้วย ไม่งั้นผู้ใช้ที่ถูกลบยังถือ id เก่าและไม่ถูกมองว่า "ยังไม่ลงทะเบียน"
            token.role_system = PENDING_ROLE;
            token.id = undefined;
            token.department = "";
            token.division = "";
          }

          if (me) {
            token.id = me.id;
            token.department = me.department_id || "";
            token.division = me.division || "";
            token.role_system = me.role_system || "member";
            token.name_en = me.name_en || "";
            token.name_th = me.name_th || "";
            token.nickname = me.nickname || "";
            token.emp_id = me.emp_id || "";
            token.position = me.position || "";
          }
        } catch (e) {
          console.error("Failed to fetch user profile from DB:", e);
        }
      }

      // Return token if initial sign-in
      if (account) {
        return token;
      }

      // Return previous token if the access token has not expired yet
      if (Date.now() < (token.accessTokenExpires as number) - 60000) {
        return token;
      }

      // ต้องอนุญาต Google ใหม่อยู่แล้ว → ไม่ต้องลอง refresh ทุก request
      if (token.error === "GoogleReconnectRequired") {
        return token;
      }

      // Access token has expired, try to update it
      return refreshAccessToken(token);
    },
    async session({ session, token }) {
      if (session.user) {
        session.accessToken = token.accessToken;
        session.error = token.error;
        session.id = token.id || "";
        session.department = token.department || "";
        session.division = token.division || "";
        session.role_system = token.role_system || PENDING_ROLE;
        session.name_en = token.name_en || "";
        session.name_th = token.name_th || "";
        session.nickname = token.nickname || "";
        session.emp_id = token.emp_id || "";
        session.position = token.position || "";
      }
      return session;
    },
  },
  events: {
    // บันทึกการเข้าสู่ระบบใน activity log (ไม่ทำให้ login ล้มถ้าบันทึกไม่ได้)
    async signIn({ user }) {
      const email = (user.email || "").toLowerCase();
      if (!email) return;
      const me = await prisma.user.findUnique({ where: { email }, select: { id: true, name_en: true, name_th: true } }).catch(() => null);
      await audit(
        { id: me?.id || null, email, name_en: me?.name_en || user.name || "", name_th: me?.name_th || "" },
        { action: "SIGN IN", entity_type: "auth", entity_id: me?.id || null, label: email, details: me ? undefined : { note: "no user record" } }
      );
    },
  },
  pages: {
    signIn: '/auth/signin',
  },
  // session หมดอายุ 12 ชั่วโมงหลัง login (ตรวจ loginAt ใน jwt callback และใน proxy)
  // สิทธิ์/role ยังอ่านจาก DB ใหม่ทุก 5 นาที
  session: {
    strategy: "jwt",
    maxAge: 12 * 60 * 60,
  },
  jwt: {
    maxAge: 12 * 60 * 60,
  },
};

const handler = NextAuth(authOptions);

/**
 * Google access token ใช้เฉพาะฝั่งเซิร์ฟเวอร์ (getServerSession) — ไม่ส่งให้เบราว์เซอร์
 * /api/auth/session คือ endpoint ที่ useSession() เรียก จึงตัด accessToken ออกก่อนตอบ
 */
async function stripTokenFromSession(res: Response): Promise<Response> {
  if (!res.ok || !(res.headers.get("content-type") || "").includes("application/json")) return res;
  const body = (await res.json()) as Record<string, unknown> | null;
  if (body && typeof body === "object") delete body.accessToken;
  const headers = new Headers(res.headers);
  headers.delete("content-length");
  return new Response(JSON.stringify(body), { status: res.status, headers });
}

type RouteCtx = { params: Promise<{ nextauth: string[] }> };

async function GET(req: Request, ctx: RouteCtx) {
  const res: Response = await handler(req, ctx);
  const { nextauth } = await ctx.params;
  return nextauth?.[0] === "session" ? stripTokenFromSession(res) : res;
}

export { GET, handler as POST };

