import { NextResponse } from "next/server";
import { safeErrorMessage } from "@/lib/apiError";
import { runDailyIssueDigest } from "@/lib/issueNotifyJob";

// สรุปปัญหารายวัน: Vercel Cron 12:00 UTC (= 19:00 เวลาไทย) จันทร์–ศุกร์
export const maxDuration = 60;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ status: "error", message: "Unauthorized" }, { status: 401 });
  }
  try {
    const summary = await runDailyIssueDigest();
    return NextResponse.json({ status: "success", data: summary });
  } catch (error: unknown) {
    console.error("cron issue-digest error:", error);
    return NextResponse.json(
      { status: "error", message: safeErrorMessage(error, "Digest failed") },
      { status: 500 }
    );
  }
}
