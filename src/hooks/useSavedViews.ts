"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/axios";
import type { SavedViewDto, SavedViewList, SavedViewPage, SavedViewVisibility } from "@/constants/savedViews";

/** ข้อความ error จาก API (ไม่งั้นใช้ข้อความสำรอง) */
export function apiErrorMessage(e: unknown, fallback: string): string {
  const err = e as { response?: { data?: { message?: unknown } } };
  const m = err.response?.data?.message;
  return typeof m === "string" && m ? m : fallback;
}

/**
 * โหลด / แก้ Saved Views ของหน้าหนึ่ง — ทุกคำสั่งโหลดรายการใหม่หลังทำเสร็จ
 * คำสั่งแก้ไข throw error เดิมของ axios ให้ผู้เรียกแสดงข้อความเอง
 */
export function useSavedViews(page: SavedViewPage) {
  const [data, setData] = useState<SavedViewList | null>(null);
  const [error, setError] = useState("");

  const reload = useCallback(async () => {
    try {
      const res = await api.get<SavedViewList>("/api/saved-views", { params: { page } });
      setData({ views: res.data.views, default_id: res.data.default_id, can_share: res.data.can_share });
      setError("");
    } catch (e) {
      setError(apiErrorMessage(e, "Could not load saved views"));
    }
  }, [page]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const create = useCallback(
    async (input: { name: string; query: string; visibility: SavedViewVisibility; make_default?: boolean }) => {
      const res = await api.post<{ view: SavedViewDto }>("/api/saved-views", { page, ...input });
      await reload();
      return res.data.view;
    },
    [page, reload]
  );

  const update = useCallback(
    async (id: string, patch: { name?: string; query?: string; visibility?: SavedViewVisibility }) => {
      const res = await api.patch<{ view: SavedViewDto }>(`/api/saved-views/${encodeURIComponent(id)}`, patch);
      await reload();
      return res.data.view;
    },
    [reload]
  );

  const remove = useCallback(
    async (id: string) => {
      await api.delete(`/api/saved-views/${encodeURIComponent(id)}`);
      await reload();
    },
    [reload]
  );

  const setDefault = useCallback(
    async (viewId: string | null) => {
      await api.put("/api/saved-views/default", { page, view_id: viewId });
      await reload();
    },
    [page, reload]
  );

  return {
    loaded: data !== null,
    views: data?.views ?? [],
    defaultId: data?.default_id ?? null,
    canShare: data?.can_share ?? false,
    error,
    reload,
    create,
    update,
    remove,
    setDefault,
  };
}
