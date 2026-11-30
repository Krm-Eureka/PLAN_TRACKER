import { NextResponse } from "next/server";
import { safeErrorMessage } from "@/lib/apiError";
import { requireUserAdmin } from "@/lib/adminGuard";
import { runDailyIssueDigest } from "@/lib/issueNotifyJob";
import { isSystemMailConfigured } from "@/lib/systemMail";

/** ตัวอย่างสรุปรายวัน (แอดมิน): คำนวณผู้รับ/จำนวนข้อความ โดยไม่ส่งอะไรและไม่บันทึก */
export async function GET() {
  try {
    const auth = await requireUserAdmin();
    if ("error" in auth) return auth.error;
    const summary = await runDailyIssueDigest({ dryRun: true });
    return NextResponse.json({
      status: "success",
      data: { ...summary, system_mail_configured: isSystemMailConfigured() },
    });
  } catch (error: unknown) {
    console.error("digest-preview error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Preview failed") }, { status: 500 });
  }
}
