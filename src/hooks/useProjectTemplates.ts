"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/axios";
import { apiErrorMessage } from "@/utils/apiErrorMessage";
import type { TemplateDetail, TemplateList, TemplateSummary } from "@/constants/projectTemplates";

/** เทมเพลตที่เปิดใช้อยู่ (โหลดเมื่อ enabled) — ใช้ในฟอร์มสร้างโปรเจกต์ / เพิ่มงานจากเทมเพลต */
export function useProjectTemplates(enabled: boolean) {
  const [templates, setTemplates] = useState<TemplateSummary[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    api
      .get<TemplateList>("/api/project-templates")
      .then((res) => alive && setTemplates(res.data.templates.filter((t) => t.task_count > 0)))
      .catch((e) => alive && setError(apiErrorMessage(e, "Could not load templates")));
    return () => {
      alive = false;
    };
  }, [enabled]);
  return { templates, error };
}

/** งานของเทมเพลตที่เลือก (ไว้แสดงตัวอย่าง) */
export function useTemplateDetail(id: string | null) {
  const [detail, setDetail] = useState<{ id: string; data: TemplateDetail } | null>(null);
  const [error, setError] = useState<{ id: string; message: string } | null>(null);
  useEffect(() => {
    if (!id) return;
    let alive = true;
    api
      .get<{ template: TemplateDetail }>(`/api/project-templates/${encodeURIComponent(id)}`)
      .then((res) => alive && setDetail({ id, data: res.data.template }))
      .catch((e) => alive && setError({ id, message: apiErrorMessage(e, "Could not load the template") }));
    return () => {
      alive = false;
    };
  }, [id]);
  return {
    template: id && detail?.id === id ? detail.data : null,
    error: id && error?.id === id ? error.message : "",
  };
}
