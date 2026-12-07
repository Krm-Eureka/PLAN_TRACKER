"use client";
import { ADMIN_CONTACT_EMAIL } from "@/constants/admin";

import { formatDateTime } from "@/utils/date";
import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Link2,
  MessageCircle,
  Send,
  Sparkles,
  Unlink,
  UserPlus,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { api as axios } from "@/lib/axios";
import { showToast } from "@/utils/toast";

export interface LineLinkStatus {
  linked: boolean;
  /** admin suspended this person's LINE access */
  suspended?: boolean;
  lineDisplayName: string | null;
  linkedAt: string | null;
  oaBasicId?: string | null;
  lineLoginEnabled?: boolean;
  activeToken: {
    token: string;
    expiresAt: string;
  } | null;
}

function buildLineAddFriendUrl(oaBasicId?: string | null): string | null {
  if (!oaBasicId) return null;
  const normalized = oaBasicId.startsWith("@") ? oaBasicId : `@${oaBasicId}`;
  return `https://line.me/R/ti/p/${encodeURIComponent(normalized)}`;
}

function buildLinePrefilledChatUrl(
  oaBasicId?: string | null,
  token?: string | null
): string | null {
  if (!oaBasicId || !token) return null;
  const normalized = oaBasicId.startsWith("@") ? oaBasicId : `@${oaBasicId}`;
  return `https://line.me/R/oaMessage/${encodeURIComponent(normalized)}/?${encodeURIComponent(token)}`;
}

function formatRemaining(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

export function LineConnectCard({
  initialStatus,
}: {
  initialStatus: LineLinkStatus;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [status, setStatus] = useState<LineLinkStatus>(initialStatus);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Handle LINE Login OAuth redirect feedback
  useEffect(() => {
    const linkedFlag = searchParams.get("lineLinked");
    const errFlag = searchParams.get("lineError");
    if (linkedFlag === "1") {
      window.dispatchEvent(new Event("line-link-updated"));
      showToast.success("LINE OA connected");
      router.replace("/settings");
    } else if (errFlag) {
      const msgMap: Record<string, string> = {
        cancelled: "LINE connection cancelled",
        invalid_state: "The connection request expired or was invalid. Please try again.",
        not_configured: "LINE Login channel is not configured on the server",
        user_not_found: "Your user account was not found",
      suspended: "Your LINE access is suspended. Please contact the system administrator.",
        no_access: "Your account has no access yet. Please contact the system administrator.",
        oauth_failed: "Could not connect with LINE Login. Try again or use a LINK- code",
        rate_limited: "Too many attempts. Please wait a few minutes and try again.",
      };
      showToast.error(msgMap[errFlag] || "Something went wrong connecting LINE");
      router.replace("/settings");
    }
  }, [searchParams, router]);

  // Live 1-second countdown while an active LINK token is displayed
  const expiresAtMs = status.activeToken
    ? new Date(status.activeToken.expiresAt).getTime()
    : null;

  useEffect(() => {
    if (!expiresAtMs) return;
    setNowMs(Date.now());
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [expiresAtMs]);

  const remainingMs = expiresAtMs !== null ? expiresAtMs - nowMs : 0;
  const isTokenExpired = Boolean(status.activeToken && remainingMs <= 0);

  const addFriendUrl = buildLineAddFriendUrl(status.oaBasicId);
  const prefilledChatUrl = !isTokenExpired
    ? buildLinePrefilledChatUrl(status.oaBasicId, status.activeToken?.token)
    : null;

  const handleGenerateCode = async () => {
    setLoading(true);
    try {
      const res = await axios.post("/api/line/link");
      if (res.data?.status === "success") {
        const nextOaId = res.data.data.oaBasicId ?? status.oaBasicId ?? null;
        setNowMs(Date.now());
        setStatus((prev) => ({
          ...prev,
          oaBasicId: nextOaId,
          activeToken: {
            token: res.data.data.token,
            expiresAt: res.data.data.expiresAt,
          },
        }));
        window.dispatchEvent(new Event("line-link-updated"));
        showToast.success("LINE OA link code created", "The code is valid for 10 minutes");

        const targetUrl = buildLineAddFriendUrl(nextOaId);
        if (targetUrl) {
          window.open(targetUrl, "_blank", "noopener,noreferrer");
        }
      }
    } catch {
      showToast.error("Could not create a link code");
    } finally {
      setLoading(false);
    }
  };

  const handleUnlink = async () => {
    setLoading(true);
    try {
      const res = await axios.delete("/api/line/link");
      if (res.data?.status === "success") {
        setStatus((prev) => ({
          linked: false,
          lineDisplayName: null,
          linkedAt: null,
          oaBasicId: prev.oaBasicId,
          lineLoginEnabled: prev.lineLoginEnabled,
          activeToken: null,
        }));
        sessionStorage.removeItem("line-link-reminder-dismissed");
        window.dispatchEvent(new Event("line-link-updated"));
        showToast.success("LINE OA disconnected");
        router.refresh();
      }
    } catch {
      showToast.error("Could not disconnect");
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      showToast.error("Could not copy");
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center justify-between gap-2 text-base">
          <span className="flex items-center gap-2">
            <MessageCircle className="w-5 h-5 text-emerald-600" />
            Connect LINE OA
          </span>
          <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${
              status.linked
                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                : "bg-slate-50 text-slate-600 border-slate-200"
            }`}
          >
            {status.suspended ? "Suspended" : status.linked ? "Connected" : "Not connected"}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {status.suspended ? (
          <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-rose-800">
            Your LINE access has been suspended by an administrator. Please contact the system administrator:{" "}
            <span className="select-all font-semibold">{ADMIN_CONTACT_EMAIL}</span>
          </div>
        ) : status.linked ? (
          <div className="space-y-3">
            <dl className="grid grid-cols-[110px_1fr] gap-y-2">
              <dt className="text-slate-500">LINE name</dt>
              <dd className="font-medium text-slate-800">
                {status.lineDisplayName || "LINE User"}
              </dd>
              <dt className="text-slate-500">Connected on</dt>
              <dd className="text-slate-700">
                {status.linkedAt
                  ? formatDateTime(status.linkedAt)
                  : "-"}
              </dd>
            </dl>
            <p className="text-xs text-slate-500">
              Ready to use in LINE OA: send{" "}
              <code className="rounded bg-slate-100 px-1 py-0.5">งานของฉัน</code>{" "}
              to see or update your tasks, or send{" "}
              <code className="rounded bg-slate-100 px-1 py-0.5">
                project-code issue-details
              </code>{" "}
              to report an issue
            </p>
            <Button
              variant="outline"
              size="sm"
              disabled={loading}
              onClick={handleUnlink}
              className="text-rose-600 hover:text-rose-700 hover:bg-rose-50 border-rose-200"
            >
              <Unlink className="w-4 h-4 mr-1.5" />
              Disconnect
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-slate-600">
              Connect your company account to LINE OA to report issues and update task status from your phone
            </p>

            {status.lineLoginEnabled && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="text-xs text-emerald-900">
                  <span className="font-semibold flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
                    Recommended: connect automatically in one click
                  </span>
                  <span className="text-emerald-700">
                    No code to copy or send; LINE OA is added as a friend automatically
                  </span>
                </div>
                <a
                  href="/api/line/oauth/start"
                  className="inline-flex items-center justify-center gap-1.5 rounded-md bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors shrink-0"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  Connect with LINE (1 click)
                </a>
              </div>
            )}

            {status.activeToken ? (
              isTokenExpired ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50/80 p-3 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-800">
                    <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                    The code expired. Create a new one.
                  </div>
                  <p className="text-xs text-amber-700">
                    Code <code className="font-mono">{status.activeToken.token}</code> expired at{" "}
                    {formatDateTime(status.activeToken.expiresAt, { timeOnly: true })}
                  </p>
                </div>
              ) : (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-emerald-800 font-medium">
                      Add LINE OA as a friend (if you haven't) and send this code in the chat within 10 minutes:
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-white border border-emerald-200 px-2 py-0.5 text-xs font-semibold text-emerald-700 tabular-nums">
                      <Clock className="w-3 h-3" />
                      {formatRemaining(remainingMs)} left
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 rounded-md bg-white border border-emerald-200 px-3 py-2">
                    <code className="text-base font-bold tracking-wider text-emerald-700">
                      {status.activeToken.token}
                    </code>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => handleCopy(status.activeToken!.token)}
                      className="h-7 px-2 text-emerald-700"
                    >
                      {copied ? (
                        <>
                          <Check className="w-3.5 h-3.5 mr-1" /> Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5 mr-1" /> Copy
                        </>
                      )}
                    </Button>
                  </div>

                  {(addFriendUrl || prefilledChatUrl) && (
                    <div className="flex flex-wrap gap-2 pt-0.5">
                      {addFriendUrl && (
                        <a
                          href={addFriendUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-md border border-emerald-300 bg-white px-2.5 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-50 transition-colors"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          Add LINE OA as friend
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                      {prefilledChatUrl && (
                        <a
                          href={prefilledChatUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 transition-colors"
                        >
                          <Send className="w-3.5 h-3.5" />
                          Open chat to send code
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  )}

                  <div className="text-[11px] text-emerald-700">
                    Expires at{" "}
                    {formatDateTime(status.activeToken.expiresAt, { timeOnly: true })}
                  </div>
                </div>
              )
            ) : null}

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant={status.lineLoginEnabled ? "outline" : "default"}
                disabled={loading}
                onClick={handleGenerateCode}
                className={
                  status.lineLoginEnabled
                    ? "border-slate-300 text-slate-700 hover:bg-slate-50"
                    : "bg-emerald-600 hover:bg-emerald-700 text-white"
                }
              >
                <Link2 className="w-4 h-4 mr-1.5" />
                {status.activeToken
                  ? "Create new code"
                  : status.lineLoginEnabled
                  ? "Create LINK- code (fallback)"
                  : addFriendUrl
                  ? "Connect & add LINE OA"
                  : "Create LINE OA link code"}
              </Button>
              {!status.activeToken && addFriendUrl && (
                <a
                  href={addFriendUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
                >
                  <UserPlus className="w-3.5 h-3.5 text-emerald-600" />
                  Add LINE OA as friend
                </a>
              )}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
