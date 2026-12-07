import { safeErrorMessage } from "@/lib/apiError";
import { NextRequest, NextResponse } from "next/server";
import { getSessionContext } from "@/lib/permissions";
import { authOptions } from "@/app/api/auth/[...nextauth]/route";
import { searchEmailThreads, getUserSignature } from "@/lib/googleMail";
import { denyInactive } from "@/lib/adminGuard";

export async function GET(req: NextRequest) {
  try {
    const session = await getSessionContext();
    const denied = denyInactive(session);
    if (denied) return denied;
    const token = session?.token;
    
    if (!token) {
      return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    }

    const url = new URL(req.url);
    const query = url.searchParams.get("q");

    if (!query) {
      return NextResponse.json({ status: "error", message: "Missing query parameter 'q'" }, { status: 400 });
    }

    const threads = await searchEmailThreads(token, query, 5);
    const signature = await getUserSignature(token);

    return NextResponse.json({ 
      status: "success", 
      data: {
        threads,
        signature
      }
    });

  } catch (error: any) {
    console.error("API Error (/api/mail/thread):", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Internal Server Error") }, { status: 500 });
  }
}
