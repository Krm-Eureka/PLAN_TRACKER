/**
 * นำเข้ารายชื่อโปรเจกต์จากชีต "Summary plan 2026" (ครั้งเดียว)
 *
 * รัน (dry run):  npx vite-node --config vitest.config.ts scripts/db/import-summary-plan.ts -- <rows.json>
 * เขียนจริง:     IMPORT_APPLY=1 DB_URL=... npx vite-node ... -- <rows.json>
 *
 * rows.json = [[แถว, Project No., Status, Project Name, Customer, firstDayOffset, lastDayOffset], ...]
 * (ไทม์ไลน์ของชีตเริ่ม 2025-01-01)
 *
 * กติกา (ตามที่ตกลง):
 *  - ดึงแค่ รหัส / ชื่อ / ลูกค้า + วันเริ่ม–จบจากไทม์ไลน์
 *  - แผนกเจ้าของ = PROJECT CONTROL (ทุกแผนกเห็นรายชื่อ, แก้ได้เฉพาะผู้รับผิดชอบ / manager ของ PC / Admin)
 *  - แถวซ้ำทุกช่อง (รหัส+ชื่อ+ลูกค้า) นับครั้งเดียว; รหัสชนกันแต่คนละงาน → เลขย่อย .n ที่ยังว่าง
 *  - รหัสแปลงไม่ได้ เช่น 26-J003-1,9 → 26J003-1.n (เลขแรกหลังรหัสหลัก + .n ที่ยังว่าง)
 *  - โปรเจกต์ที่มีในระบบแล้วข้าม ไม่เขียนทับ
 *  - สถานะจากไทม์ไลน์: จบแล้ว → Done, ยังมีแผนต่อ → In Progress, ยังไม่เริ่ม/ไม่มีแผน → Planning
 */
import fs from "node:fs";
import pg from "pg";
import { v7 as uuidv7 } from "uuid";
import { normalizeNewProjectCode, parseProjectCode, formatProjectNumber } from "@/utils/projectCode";
import { normalizeCustomerName } from "@/utils/customerName";

const TIMELINE_START = "2025-01-01";
const TODAY = new Date().toISOString().slice(0, 10);

type SheetRow = [number, string, string, string, string, number, number];

const addDays = (n: number) => {
  const d = new Date(`${TIMELINE_START}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const clean = (s: string) => String(s || "").replace(/\s+/g, " ").trim();

async function main() {
  const file = process.argv[process.argv.length - 1];
  const rows: SheetRow[] = JSON.parse(fs.readFileSync(file, "utf8"));
  const apply = process.env.IMPORT_APPLY === "1";
  const db = new pg.Client({ connectionString: process.env.DB_URL, ssl: { rejectUnauthorized: false } });
  await db.connect();

  const existingCodes = (await db.query(`select project_code from "Project"`)).rows.map((r) => r.project_code as string);
  // แผนกเจ้าของ: PROJECT CONTROL (ทุกแผนกเห็นรายชื่อได้อยู่แล้ว แก้ไขได้เฉพาะผู้รับผิดชอบ / manager ของ PC / Admin)
  const ownerName = process.env.OWNER_DEPT || "PROJECT CONTROL";
  const departments = (
    await db.query(`select department_id from "Department" where upper(coalesce(department_name, name)) = upper($1)`, [ownerName])
  ).rows.map((r) => r.department_id as string);
  if (departments.length !== 1) throw new Error(`owner department not found: ${ownerName}`);
  const existingCustomers = (await db.query(`select id, normalized_name from "Customer"`)).rows as { id: string; normalized_name: string }[];

  const used = new Set(existingCodes.map((c) => (normalizeNewProjectCode(c) || c).toUpperCase()));
  const report: Record<string, unknown[]> = { exists: [], identicalDuplicate: [], renumbered: [], fixedCode: [], skipped: [] };

  type Plan = { row: number; sheetCode: string; code: string; name: string; customer: string; start: string; end: string; status: string };
  const plans: Plan[] = [];
  const pending: { r: SheetRow; name: string; base: string; major: number; reason: "duplicate" | "invalid" }[] = [];
  const seenExact = new Set<string>();

  // แถวที่เป็นโปรเจกต์จริง
  const projectRows = rows.filter(([, code, , name]) => {
    const c = clean(code);
    const n = clean(name);
    return c && n && c !== "-" && c !== "Project No." && !/^project\s/i.test(c) && !/new project/i.test(n);
  });

  const statusOf = (first: number, last: number) => {
    if (first < 0) return "Planning";
    const start = addDays(first);
    const end = addDays(last);
    if (end < TODAY) return "Done";
    if (start > TODAY) return "Planning";
    return "In Progress";
  };

  const nextFree = (base: string, major: number) => {
    for (let n = 1; n < 1000; n++) {
      const code = `${base}-${major}.${n}`;
      if (!used.has(code.toUpperCase())) return code;
    }
    throw new Error(`no free code for ${base}-${major}`);
  };

  for (const r of projectRows) {
    const [rowNo, rawCell, , rawName, rawCustomer, first, last] = r;
    const [token, ...rest] = clean(rawCell).split(" ");
    const name = rest.length ? `${clean(rawName)} (${rest.join(" ")})` : clean(rawName);
    const exactKey = `${token}|${name}|${clean(rawCustomer)}`.toUpperCase();
    if (seenExact.has(exactKey)) {
      report.identicalDuplicate.push({ row: rowNo, code: token, name });
      continue;
    }
    seenExact.add(exactKey);

    const norm = normalizeNewProjectCode(token);
    if (norm) {
      const k = norm.toUpperCase();
      if (existingCodes.some((c) => (normalizeNewProjectCode(c) || c).toUpperCase() === k)) {
        report.exists.push({ row: rowNo, code: norm, name });
        continue;
      }
      if (!used.has(k)) {
        used.add(k);
        plans.push({ row: rowNo, sheetCode: token, code: norm, name, customer: clean(rawCustomer), start: first >= 0 ? addDays(first) : "", end: last >= 0 ? addDays(last) : "", status: statusOf(first, last) });
        continue;
      }
      const p = parseProjectCode(norm)!;
      const base = `${p.year}${p.type}${formatProjectNumber(p.no)}`;
      const major = p.sub ? Number(p.sub.split(".")[0]) : 0;
      pending.push({ r, name, base, major, reason: "duplicate" });
      continue;
    }

    // รหัสแปลงไม่ได้ → รหัสหลัก + เลขแรกที่ตามมา
    const m = token.toUpperCase().match(/^(\d{2})-?([A-Z]{1,4})-?(\d{1,5})(.*)$/);
    if (!m) {
      report.skipped.push({ row: rowNo, code: token, name, why: "ไม่มีรหัสหลักที่อ่านได้" });
      continue;
    }
    const base = `${m[1]}${m[2]}${formatProjectNumber(Number(m[3]))}`;
    const after = m[4].match(/^-(\d+)/);
    pending.push({ r, name, base, major: after ? Number(after[1]) : 0, reason: "invalid" });
  }

  // รหัสที่ชน/แปลงไม่ได้ ได้เลขย่อย .n ที่ยังว่าง (ทำหลังรหัสปกติ เพื่อไม่แย่งรหัสเดิม)
  for (const { r, name, base, major, reason } of pending) {
    const [rowNo, rawCell, , , rawCustomer, first, last] = r;
    const code = nextFree(base, major);
    used.add(code.toUpperCase());
    (reason === "duplicate" ? report.renumbered : report.fixedCode).push({ row: rowNo, sheet: clean(rawCell).split(" ")[0], code, name });
    plans.push({ row: rowNo, sheetCode: clean(rawCell).split(" ")[0], code, name, customer: clean(rawCustomer), start: first >= 0 ? addDays(first) : "", end: last >= 0 ? addDays(last) : "", status: statusOf(first, last) });
  }

  // ลูกค้า
  const customerKeys = new Map<string, string>(); // key -> display
  for (const p of plans) {
    const k = normalizeCustomerName(p.customer);
    if (k && !customerKeys.has(k)) customerKeys.set(k, p.customer);
  }
  const newCustomers = [...customerKeys.entries()].filter(([k]) => !existingCustomers.some((c) => c.normalized_name === k));

  const summary = {
    sheetProjectRows: projectRows.length,
    toImport: plans.length,
    existsSkipped: report.exists.length,
    identicalDuplicates: report.identicalDuplicate.length,
    renumbered: report.renumbered.length,
    fixedCodes: report.fixedCode.length,
    skipped: report.skipped.length,
    newCustomers: newCustomers.length,
    status: plans.reduce<Record<string, number>>((a, p) => ((a[p.status] = (a[p.status] || 0) + 1), a), {}),
    departments: departments.length,
  };
  fs.writeFileSync(file.replace(/\.json$/, ".plan.json"), JSON.stringify({ summary, report, plans }, null, 1));
  console.log(JSON.stringify(summary, null, 1));
  console.log("renumbered:", JSON.stringify(report.renumbered));
  console.log("fixedCode:", JSON.stringify(report.fixedCode));
  console.log("exists:", JSON.stringify(report.exists));
  console.log("skipped:", JSON.stringify(report.skipped));

  if (!apply) {
    await db.end();
    return;
  }

  await db.query("BEGIN");
  try {
    const customerId = new Map<string, string>(existingCustomers.map((c) => [c.normalized_name, c.id]));
    for (const [k, display] of newCustomers) {
      const id = uuidv7();
      const isThai = /[฀-๿]/.test(display);
      await db.query(
        `insert into "Customer"(id, name_en, name_th, normalized_name, updated_at) values ($1,$2,$3,$4,now())`,
        [id, isThai ? null : display, isThai ? display : null, k]
      );
      customerId.set(k, id);
    }
    for (const p of plans) {
      const id = uuidv7();
      const k = normalizeCustomerName(p.customer);
      await db.query(
        `insert into "Project"(id, project_code, project_name, client_name, customer_id, start_date, end_date, status, priority, department, manager_id, color, progress, updated_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,'Medium',$9,null,'#10b981','',now())`,
        [id, p.code, p.name, p.customer, k ? customerId.get(k) : null, p.start, p.end, p.status, departments.join(", ")]
      );
      for (const d of departments) {
        await db.query(`insert into "ProjectDepartment"(project_id, department_id) values ($1,$2)`, [id, d]);
      }
    }
    await db.query(
      `insert into "Log"(id, action, project_id, project_name, user_name, user_email, created_at) values ($1,'IMPORT PROJECTS','',$2,'system import','',now())`,
      [uuidv7(), `นำเข้าจาก Summary plan 2026: ${plans.length} โปรเจกต์, ลูกค้าใหม่ ${newCustomers.length}`]
    );
    await db.query("COMMIT");
    console.log(`APPLIED: ${plans.length} projects, ${newCustomers.length} customers`);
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
