import { safeErrorMessage } from "@/lib/apiError";
import { NextRequest, NextResponse } from "next/server";
import { getSessionContext } from "@/lib/permissions";
import { enforceRateLimit } from "@/lib/rateLimitGuard";
import { authOptions } from "@/app/api/auth/[...nextauth]/route";
import { google } from "@/lib/googleClient";

export async function POST(req: NextRequest) {
  try {
    const session = await getSessionContext();
    const token = session?.token;
    
    if (!token) {
      return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
    }

    const { targetUser } = await req.json();
    if (!targetUser) {
      return NextResponse.json({ status: "error", message: "Missing targetUser" }, { status: 400 });
    }
    const limited = await enforceRateLimit("chat_send", session?.id);
    if (limited) return limited;

    const auth = new google.auth.OAuth2();
    auth.setCredentials({ access_token: token });
    const chat = google.chat({ version: "v1", auth });

    // Ensure the targetUser is in the format "users/{id}"
    // The People API returns "people/{id}", so we need to replace "people/" with "users/"
    const chatUserResource = targetUser.replace('people/', 'users/');

    const requestBody = {
      space: {
        spaceType: "DIRECT_MESSAGE",
        singleUserBotDm: false,
      },
      memberships: [
        {
          member: {
            name: chatUserResource,
            type: "HUMAN",
          },
        },
      ],
    };

    const res = await chat.spaces.setup({
      requestBody,
    });

    return NextResponse.json({ status: "success", data: res.data });
  } catch (error: any) {
    console.error("Failed to create chat space:", error);
    return NextResponse.json(
      { status: "error", message: safeErrorMessage(error, "Failed to create chat space") },
      { status: 500 }
    );
  }
}
