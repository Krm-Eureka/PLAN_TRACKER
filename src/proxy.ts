import {
  STATIC_SECURITY_HEADERS,
  buildCspHeader,
} from "@/lib/securityHeaders";
import { IS_TEST_MODE } from "@/lib/testMode";
import { withAuth } from "next-auth/middleware";
import { getToken } from "next-auth/jwt";
import { NextRequest, NextResponse } from "next/server";

function applySecurityHeaders(req: NextRequest): NextResponse {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const isDev = process.env.NODE_ENV === "development";
  const forwardedProto = req.headers.get("x-forwarded-proto");
  const isHttps =
    req.nextUrl.protocol === "https:" || forwardedProto === "https";

  const csp = buildCspHeader({
    nonce,
    isDev,
    upgradeInsecureRequests: isHttps,
  });

  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const response = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });

  for (const { key, value } of STATIC_SECURITY_HEADERS) {
    response.headers.set(key, value);
  }
  response.headers.set("Content-Security-Policy", csp);

  return response;
}

const authMiddleware = withAuth(
  (req) => applySecurityHeaders(req),
  {
    pages: {
      signIn: "/auth/signin",
    },
    callbacks: {
      // ต้องมี token, ยังไม่เกิน 12 ชม. หลัง login และไม่ติดสถานะให้ login ใหม่
      authorized: ({ token }) => {
        if (!token) return false;
        const loginAt = Number((token as { loginAt?: number }).loginAt || 0);
        const err = (token as { error?: string }).error;
        if (err === "SessionExpired" || err === "GoogleReconnectRequired") return false;
        return !loginAt || Date.now() - loginAt <= 12 * 60 * 60 * 1000;
      },
    },
  }
);

export default async function middleware(req: NextRequest, event: any) {
  if (req.nextUrl.pathname.startsWith("/auth/signin")) {
    return applySecurityHeaders(req);
  }
  if (IS_TEST_MODE) {
    return applySecurityHeaders(req);
  }
  // ยังไม่มีสิทธิ์ Google ที่ใช้ได้ (เช่น login ครั้งแรกหลังเปลี่ยนระบบ) → ไปหน้า login พร้อมขอสิทธิ์ Google ใหม่
  // ถ้าไม่ทำตรงนี้ จะวนกลับหน้า login แบบไม่ขอสิทธิ์ แล้วติด error เดิมซ้ำ
  const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET }).catch(() => null);
  if ((token as { error?: string } | null)?.error === "GoogleReconnectRequired") {
    const url = req.nextUrl.clone();
    url.pathname = "/auth/signin";
    url.search = "";
    url.searchParams.set("reconsent", "1");
    url.searchParams.set("callbackUrl", req.nextUrl.pathname + req.nextUrl.search);
    return NextResponse.redirect(url);
  }
  return (authMiddleware as any)(req, event);
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - api/auth (NextAuth API routes)
     * - api/cron (Vercel Cron — ป้องกันด้วย CRON_SECRET ใน route เอง)
     * - api/webhooks/line (LINE OA Webhook — ป้องกันด้วย X-Line-Signature ใน route เอง)
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - line/ (public images LINE servers fetch, e.g. the help guide)
     */
    "/((?!api/auth|api/cron|api/webhooks/line|line/|_next/static|_next/image|favicon.ico).*)",
  ],
};

