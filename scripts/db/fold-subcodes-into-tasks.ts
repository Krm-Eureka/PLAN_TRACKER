/**
 * รวมโปรเจกต์ที่มีเลขย่อย (เช่น 26M004-1 … 26M004-6, 26J003-1.1) เข้าเป็น task ของโปรเจกต์หลัก (26M004, 26J003)
 * ใช้กับโปรเจกต์ที่นำเข้าจาก Summary plan 2026 เท่านั้น (ตรวจจาก Log การนำเข้า + ยังไม่มี task/issue/plan)
 *
 * dry run:  DB_URL=... npx vite-node --config vitest.config.ts scripts/db/fold-subcodes-into-tasks.ts
 * เขียนจริง: FOLD_APPLY=1 ...
 *
 * - โปรเจกต์หลักมีอยู่แล้ว → เพิ่ม task เข้าไป (ไม่แก้ข้อมูลโปรเจกต์เดิม)
 * - ยังไม่มี → สร้างใหม่: ชื่อ/ลูกค้าจากรายการย่อย, วันเริ่ม = เร็วสุด, วันจบ = ช้าสุด, แผนก PROJECT CONTROL
 * - task: "<รหัสย่อย> · <ชื่อ>", วันที่และสถานะตามรายการย่อย (Done → Done 100%, In Progress → In Progress, Planning → To Do)
 * - สถานะโปรเจกต์หลักคำนวณจาก task (ครบ = Done, เริ่มแล้ว = In Progress, ยังไม่เริ่ม = Planning)
 * - ลบโปรเจกต์ย่อยหลังย้ายแล้ว (เฉพาะที่ไม่มี task/issue/plan ผูกอยู่)
 */
import pg from "pg";
import { v7 as uuidv7 } from "uuid";
import { parseProjectCode, formatProjectNumber } from "@/utils/projectCode";

type P = {
  id: string;
  project_code: string;
  project_name: string;
  client_name: string | null;
  customer_id: string | null;
  start_date: string | null;
  end_date: string | null;
  status: string;
  created_at: Date;
};

async function main() {
  const apply = process.env.FOLD_APPLY === "1";
  const db = new pg.Client({ connectionString: process.env.DB_URL, ssl: { rejectUnauthorized: false } });
  await db.connect();

  // โปรเจกต์ที่นำเข้าวันนี้ (ผูกแผนก PROJECT CONTROL) และยังไม่มีอะไรผูก
  const imported: P[] = (
    await db.query(`
      select p.id, p.project_code, p.project_name, p.client_name, p.customer_id, p.start_date, p.end_date, p.status, p.created_at
      from "Project" p
      join "ProjectDepartment" pd on pd.project_id = p.id
      join "Department" d on d.department_id = pd.department_id
      where upper(coalesce(d.department_name, d.name)) = 'PROJECT CONTROL'
        and not exists (select 1 from "Task" t where t.project_id = p.id)
        and not exists (select 1 from "ProjectIssue" i where i.project_id = p.id)
        and not exists (select 1 from "Plan" pl where pl.project_id = p.id)
      order by p.project_code`)
  ).rows;
  const all: { id: string; project_code: string }[] = (await db.query(`select id, project_code from "Project"`)).rows;
  const pcDept = (
    await db.query(`select department_id from "Department" where upper(coalesce(department_name, name)) = 'PROJECT CONTROL'`)
  ).rows[0].department_id as string;

  // จัดกลุ่มตามรหัสหลัก เฉพาะรายการที่มีเลขย่อย
  const groups = new Map<string, P[]>();
  for (const p of imported) {
    const c = parseProjectCode(p.project_code);
    if (!c || !c.sub) continue;
    const base = `${c.year}${c.type}${formatProjectNumber(c.no)}`;
    groups.set(base, [...(groups.get(base) || []), p]);
  }

  const mostCommon = (xs: (string | null)[]) => {
    const m = new Map<string, number>();
    xs.filter(Boolean).forEach((x) => m.set(x!, (m.get(x!) || 0) + 1));
    return [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  };
  /** ชื่อโปรเจกต์หลัก: ชื่อเดียวกันทั้งหมด → ใช้เลย; ไม่งั้นใช้ส่วนต้นที่เหมือนกัน (ไม่นับรายการ -0.x ที่แก้รหัสมา)
   *  ถ้าไม่มีส่วนร่วมที่ใช้ได้ → "<ลูกค้า> – n รายการ" ให้ทีมตั้งชื่อเองทีหลัง */
  const commonName = (items: P[], client: string | null) => {
    const core = items.filter((i) => !/-0\.\d+$/.test(i.project_code));
    const names = (core.length ? core : items).map((i) => i.project_name);
    if (new Set(names).size === 1) return names[0];
    let pre = names[0];
    for (const n of names) while (!n.startsWith(pre)) pre = pre.slice(0, -1);
    // ตัดวงเล็บที่เปิดค้าง / ตัวคั่นท้าย / คำที่ถูกตัดครึ่ง
    if ((pre.match(/\(/g) || []).length > (pre.match(/\)/g) || []).length) pre = pre.slice(0, pre.lastIndexOf("("));
    pre = pre.replace(/[\s(\-:#,]+$/, "").trim();
    if (!/\s$/.test(names[0].slice(0, pre.length + 1)) && names.some((n) => /\w/.test(n.charAt(pre.length)))) {
      pre = pre.replace(/\S+$/, "").trim();
    }
    return pre.length >= 10 ? pre : `${client || "โปรเจกต์"} – ${items.length} รายการ`;
  };
  const taskStatus = (s: string) => (s === "Done" ? "Done" : s === "In Progress" ? "In Progress" : "To Do");

  const plan = [...groups.entries()].map(([base, items]) => {
    const existing = all.find((a) => a.project_code.toUpperCase() === base.toUpperCase());
    const sorted = [...items].sort((a, b) => a.project_code.localeCompare(b.project_code, undefined, { numeric: true }));
    const starts = sorted.map((i) => i.start_date).filter(Boolean).sort();
    const ends = sorted.map((i) => i.end_date).filter(Boolean).sort();
    const tasks = sorted.map((i) => ({ fromId: i.id, code: i.project_code, name: i.project_name, start: i.start_date || "", due: i.end_date || "", status: taskStatus(i.status) }));
    const done = tasks.filter((t) => t.status === "Done").length;
    const started = tasks.some((t) => t.status !== "To Do");
    return {
      base,
      existing: existing?.id || null,
      name: commonName(sorted, mostCommon(sorted.map((i) => i.client_name))),
      client_name: mostCommon(sorted.map((i) => i.client_name)),
      customer_id: mostCommon(sorted.map((i) => i.customer_id)),
      start: starts[0] || "",
      end: ends[ends.length - 1] || "",
      status: done === tasks.length ? "Done" : started ? "In Progress" : "Planning",
      progress: String(Math.round((done / tasks.length) * 100)),
      tasks,
    };
  });

  const summary = {
    importedFree: imported.length,
    groups: plan.length,
    subProjectsToFold: plan.reduce((n, g) => n + g.tasks.length, 0),
    attachToExisting: plan.filter((g) => g.existing).map((g) => g.base),
    projectsAfter: all.length - plan.reduce((n, g) => n + g.tasks.length, 0) + plan.filter((g) => !g.existing).length,
  };
  console.log(JSON.stringify(summary, null, 1));
  for (const g of plan) {
    console.log(`${g.base}${g.existing ? " (มีอยู่แล้ว)" : ""} | ${g.name} | ${g.client_name} | ${g.start}→${g.end} | ${g.status} | ${g.tasks.map((t) => t.code).join(", ")}`);
  }
  if (!apply) {
    await db.end();
    return;
  }

  await db.query("BEGIN");
  try {
    for (const g of plan) {
      let projectId = g.existing;
      if (!projectId) {
        projectId = uuidv7();
        await db.query(
          `insert into "Project"(id, project_code, project_name, client_name, customer_id, start_date, end_date, status, priority, department, manager_id, color, progress, updated_at)
           values ($1,$2,$3,$4,$5,$6,$7,$8,'Medium',$9,null,'#10b981',$10,now())`,
          [projectId, g.base, g.name, g.client_name || "", g.customer_id, g.start, g.end, g.status, pcDept, g.progress]
        );
        await db.query(`insert into "ProjectDepartment"(project_id, department_id) values ($1,$2)`, [projectId, pcDept]);
      }
      const maxOrder = (
        await db.query(`select coalesce(max(task_order), '000') o from "Task" where project_id = $1`, [projectId])
      ).rows[0].o as string;
      let order = Number(maxOrder) || 0;
      for (const t of g.tasks) {
        order++;
        await db.query(
          `insert into "Task"(id, project_id, task_name, start_date, due_date, update_date, status, priority, task_order, percent_complete, custom_data, updated_at)
           values ($1,$2,$3,$4,$5,$6,$7,'Medium',$8,$9,$10,now())`,
          [
            uuidv7(),
            projectId,
            `${t.code} · ${t.name}`,
            t.start,
            t.due,
            t.status === "Done" ? t.due : null,
            t.status,
            String(order).padStart(3, "0"),
            t.status === "Done" ? "100" : "0",
            JSON.stringify({ sheet_code: t.code }),
          ]
        );
        await db.query(`delete from "Project" where id = $1`, [t.fromId]);
      }
    }
    await db.query(
      `insert into "Log"(id, action, project_id, project_name, user_name, user_email, created_at) values ($1,'FOLD SUBCODES','',$2,'system import','',now())`,
      [uuidv7(), `รวมรหัสย่อยเป็น task: ${summary.subProjectsToFold} รายการ → ${summary.groups} โปรเจกต์หลัก`]
    );
    await db.query("COMMIT");
    console.log("APPLIED");
  } catch (e) {
    await db.query("ROLLBACK");
    throw e;
  } finally {
    await db.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
