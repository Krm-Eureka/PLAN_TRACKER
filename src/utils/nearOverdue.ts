/**
 * แจ้งเตือน "งานใกล้เลยกำหนด" (pure) — จัดกลุ่มตามโปรเจกต์ของ task (Task.project_id)
 * Task.project_id เก็บได้ทั้ง Project.id และ project_code (ข้อมูลเก่า) จึงหาโปรเจกต์ได้ทั้งสองแบบ
 * เดิมจัดกลุ่มด้วย parent_task_id (งานแม่) แล้วลิงก์ไป /projects/<id ของงานแม่> ซึ่งเปิดไม่ได้
 */

export type NearOverdueTask = {
  id: string;
  project_id: string | null;
  task_name: string | null;
  task_order?: string | null;
};

export type NearOverdueProject = {
  id: string;
  project_code: string | null;
  project_name: string | null;
};

export type NearOverdueNotification = {
  id: string;
  title: string;
  message: string;
  is_read: "false";
  link: string;
  created_at: string;
  type: "alert";
  task_ids: string[];
};

const NO_PROJECT = "none";

/** ค่า project_id ที่ต้องใช้หาโปรเจกต์ (id หรือ project_code) */
export function nearOverdueProjectKeys(tasks: NearOverdueTask[]): string[] {
  return [...new Set(tasks.map((t) => t.project_id || "").filter(Boolean))];
}

export function buildNearOverdueNotifications(
  tasks: NearOverdueTask[],
  projects: NearOverdueProject[],
  now: Date = new Date()
): NearOverdueNotification[] {
  const byKey = new Map<string, NearOverdueProject>();
  for (const p of projects) {
    byKey.set(p.id, p);
    if (p.project_code) byKey.set(p.project_code, p);
  }

  // กลุ่มตาม Project.id จริง (task ที่อ้าง id กับ project_code ของโปรเจกต์เดียวกันรวมกลุ่มเดียว)
  const groups = new Map<string, { project: NearOverdueProject | null; tasks: NearOverdueTask[] }>();
  for (const t of tasks) {
    const project = t.project_id ? byKey.get(t.project_id) ?? null : null;
    const key = project ? project.id : t.project_id || NO_PROJECT;
    const g = groups.get(key) ?? { project, tasks: [] };
    g.tasks.push(t);
    groups.set(key, g);
  }

  return [...groups.entries()].map(([key, g]) => {
    const name = g.project
      ? [g.project.project_code, g.project.project_name].filter(Boolean).join(" ") || "Unknown Project"
      : key === NO_PROJECT
        ? "No Project"
        : "Unknown Project";
    const taskNames = g.tasks.map((t) => (t.task_order ? `${t.task_order}. ${t.task_name ?? ""}` : t.task_name ?? "")).join(", ");
    return {
      id: `near-overdue-${key}`,
      title: `Tasks due soon: ${name}`,
      message: `${g.tasks.length} task(s) due within 30 minutes: ${taskNames}`,
      is_read: "false",
      // โปรเจกต์ที่หาไม่เจอ → ไปหน้า Tasks แทนลิงก์เสีย
      link: g.project ? `/projects/${encodeURIComponent(g.project.id)}` : "/tasks",
      created_at: now.toISOString(),
      type: "alert",
      // ส่ง id ของ task ไปด้วย ให้หน้าเว็บจำไว้และไม่เตือนซ้ำ
      task_ids: g.tasks.map((t) => t.id),
    };
  });
}
