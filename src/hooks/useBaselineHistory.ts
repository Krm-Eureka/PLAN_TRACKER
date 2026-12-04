"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/axios";
import { apiErrorMessage } from "@/utils/apiErrorMessage";
import type { BaselineSummaryDto } from "@/constants/baseline";

/** baseline ปัจจุบัน + ประวัติทุกเวอร์ชันของโปรเจกต์ (โหลดเมื่อ projectKey มีค่า; reloadKey เปลี่ยน = โหลดใหม่) */
export function useBaselineHistory(projectKey: string | null, reloadKey = 0) {
  const [state, setState] = useState<{ key: string; data: BaselineSummaryDto | null; error: string } | null>(null);
  useEffect(() => {
    if (!projectKey) return;
    let alive = true;
    const key = `${projectKey}:${reloadKey}`;
    api
      .get<{ baseline: BaselineSummaryDto }>(`/api/projects/${encodeURIComponent(projectKey)}/baseline`)
      .then((res) => alive && setState({ key, data: res.data.baseline, error: "" }))
      .catch((e) => alive && setState({ key, data: null, error: apiErrorMessage(e, "Could not load the baseline history") }));
    return () => {
      alive = false;
    };
  }, [projectKey, reloadKey]);
  const current = state && state.key === `${projectKey}:${reloadKey}` ? state : null;
  return { summary: current?.data ?? null, error: current?.error ?? "", loading: Boolean(projectKey) && !current };
}
