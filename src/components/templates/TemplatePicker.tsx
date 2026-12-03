"use client";

import { useMemo } from "react";
import type { TemplateSummary } from "@/constants/projectTemplates";

/** ตัวอักษรประเภทจากรหัสโปรเจกต์ เช่น 26M030 → M, 26MD004 → MD */
export function projectTypeOf(code: string | null | undefined): string | null {
  return /^\d{2}([A-Za-z]{1,4})/.exec(String(code || "").trim())?.[1]?.toUpperCase() ?? null;
}

/**
 * เลือกเทมเพลต: เทมเพลตที่ประเภทตรงกับรหัสโปรเจกต์ขึ้นก่อน (กลุ่ม "Suggested")
 * value "" = ไม่ใช้เทมเพลต
 */
export function TemplatePicker({
  templates,
  value,
  onChange,
  projectCode,
  id,
  className,
  allowNone = true,
}: {
  templates: TemplateSummary[];
  value: string;
  onChange: (id: string) => void;
  projectCode?: string | null;
  id?: string;
  className?: string;
  allowNone?: boolean;
}) {
  const type = projectTypeOf(projectCode);
  const [suggested, others] = useMemo(() => {
    const s = type ? templates.filter((t) => t.project_type === type) : [];
    return [s, templates.filter((t) => !s.includes(t))];
  }, [templates, type]);
  const label = (t: TemplateSummary) => `${t.name} · ${t.task_count} task${t.task_count === 1 ? "" : "s"}`;

  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={className}>
      {allowNone ? <option value="">No template — start empty</option> : <option value="">Choose a template…</option>}
      {suggested.length > 0 && (
        <optgroup label={`Suggested for type ${type}`}>
          {suggested.map((t) => (
            <option key={t.id} value={t.id}>{label(t)}</option>
          ))}
        </optgroup>
      )}
      {others.length > 0 &&
        (suggested.length > 0 ? (
          <optgroup label="Other templates">
            {others.map((t) => (
              <option key={t.id} value={t.id}>{label(t)}</option>
            ))}
          </optgroup>
        ) : (
          others.map((t) => (
            <option key={t.id} value={t.id}>{label(t)}</option>
          ))
        ))}
    </select>
  );
}
