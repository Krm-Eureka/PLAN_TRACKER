"use client";

import { useState } from "react";
import { LayoutTemplate } from "lucide-react";
import { Button } from "@/components/ui/button";
import { phaseTagsOf } from "@/constants/phaseTags";
import { taskTypeOf } from "@/constants/taskTypes";
import { templateTasksFromProject } from "@/utils/projectTemplates";
import { TEMPLATE_PRIORITIES } from "@/constants/projectTemplates";
import { TemplateEditor, type TemplateDraft } from "@/components/templates/TemplateEditor";
import { api } from "@/lib/axios";
import { showToast } from "@/utils/toast";
import { apiErrorMessage } from "@/utils/apiErrorMessage";
import type { TemplateList } from "@/constants/projectTemplates";
import { projectTypeOf } from "@/components/templates/TemplatePicker";

type ProjectTask = {
  id: string;
  parent_task_id?: string | null;
  task_name?: string | null;
  description?: string | null;
  priority?: string | null;
  start_date?: string | null;
  due_date?: string | null;
  custom_data?: unknown;
};

/**
 * บันทึกโปรเจกต์เป็นเทมเพลต: แปลงวันจริงเป็น "วันที่ N นับจากวันเริ่มโปรเจกต์" แล้วเปิดหน้าแก้ไข
 * ให้ตัด/แก้งานก่อนบันทึก (เทมเพลตไม่เก็บผู้รับผิดชอบ)
 */
export function SaveAsTemplateButton({
  project,
  tasks,
}: {
  project: { project_code?: string | null; project_name?: string | null; start_date?: string | null };
  tasks: ProjectTask[];
}) {
  const [draft, setDraft] = useState<TemplateDraft | null>(null);
  const [taskLimit, setTaskLimit] = useState<number | null>(null);
  const [opening, setOpening] = useState(false);

  const openEditor = async () => {
    if (opening) return;
    // เพดานงานต่อเทมเพลตที่แอดมินตั้งไว้ (ดึงทุกครั้ง เผื่อเพิ่งเปลี่ยน)
    setOpening(true);
    try {
      const res = await api.get<TemplateList>("/api/project-templates");
      setTaskLimit(res.data.task_limit);
    } catch (e) {
      showToast.error(apiErrorMessage(e, "Could not open the template editor"));
      return;
    } finally {
      setOpening(false);
    }
    const ordered = [...tasks].filter((t) => String(t.task_name || "").trim());
    const converted = templateTasksFromProject(
      ordered.map((t) => ({
        id: t.id,
        parent_task_id: t.parent_task_id ?? null,
        task_name: String(t.task_name || ""),
        description: t.description,
        priority: (TEMPLATE_PRIORITIES as readonly string[]).includes(String(t.priority)) ? t.priority : null,
        start_date: t.start_date,
        due_date: t.due_date,
        task_type: taskTypeOf(t.custom_data),
        phase_tags: phaseTagsOf(t.custom_data),
      })),
      project.start_date
    );
    const type = projectTypeOf(project.project_code);
    setDraft({
      name: `${project.project_name || project.project_code || "Project"} template`.slice(0, 100),
      description: project.project_code ? `Made from ${project.project_code}` : null,
      project_type: type,
      is_active: true,
      tasks: converted,
    });
  };

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          void openEditor();
        }}
        disabled={opening}
        title="Save this project's tasks as a reusable template"
        className="gap-1.5"
      >
        <LayoutTemplate className="h-4 w-4" />
        <span className="hidden sm:inline">Save as template</span>
      </Button>
      {draft && taskLimit !== null && (
        <TemplateEditor initial={draft} taskLimit={taskLimit} onClose={() => setDraft(null)} onSaved={() => setDraft(null)} />
      )}
    </>
  );
}
