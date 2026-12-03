import { childrenMap, descendantsOf } from "@/utils/graph";
/**
 * กฎการมองเห็นโปรเจกต์ (ส่วนคำนวณล้วน ไม่แตะ DB — ทดสอบได้)
 *
 * "เห็นรายละเอียด" (task, Gantt, issue ทั้งหมด) ได้เมื่อ:
 *  - viewScope = GLOBAL → ทุกโปรเจกต์
 *  - เป็นผู้รับผิดชอบหลักคนใดคนหนึ่ง หรือได้รับ task ในโปรเจกต์ (ทุก scope ยกเว้นไม่มีสิทธิ์ใดเลย)
 *  - viewScope = DEPT และแผนกของโปรเจกต์อยู่ใน "ขอบเขตแผนก" ของฉัน = แผนกของฉัน + หน่วยย่อยทุกชั้นใต้แผนก
 *    (เช่น หัวหน้า DEPARTMENT เห็นงานของ TEAM ใต้แผนก — ดู departmentScopeCodes)
 *    (โปรเจกต์ที่ยังไม่มีแผนก → ใช้แผนกของผู้รับผิดชอบหลักแทน; ไม่มีทั้งคู่ = ไม่เห็น)
 * ส่วน "รายชื่อโปรเจกต์" (รหัส ชื่อ ลูกค้า สถานะ แผนก ผู้รับผิดชอบ) ทุกคนที่ login เห็นได้
 */

export type ViewScope = "GLOBAL" | "DEPT" | "OWNED" | "NONE";

export type AccessProject = {
  id: string;
  departmentCodes: string[]; // รหัสแผนก (Department.department_id)
  managerIds: string[];
};

export type AccessInput = {
  userId: string;
  myDeptCode: string; // ตัวเล็ก, "" = ไม่มีแผนก
  scope: ViewScope;
  projects: AccessProject[];
  assignedProjectIds: Set<string>;
  userDeptById: Map<string, string>; // user id → รหัสแผนกตัวเล็ก (ใช้ตอนโปรเจกต์ไม่มีแผนก)
  /** ขอบเขตแผนก (ตัวเล็ก) จาก departmentScopeCodes — ไม่ส่ง = แผนกของฉันแผนกเดียว */
  deptScope?: ReadonlySet<string>;
};

export type DeptNode = { id?: string | null; department_id: string; parent_department_id?: string | null };

/**
 * ขอบเขตแผนกของผู้ใช้: แผนกของตัวเอง + หน่วยย่อยทุกชั้น (ตามต้นไม้ parent_department_id)
 * คืนค่าตัวเล็ก ทั้งรหัสแผนก (department_id) และ Department.id (ข้อมูลเก่าบางแถวเก็บเป็น id)
 * แผนกที่หาในต้นไม้ไม่เจอ → คืนแค่ค่าที่ส่งมา
 */
export function departmentScopeCodes(myCode: string, nodes: readonly DeptNode[]): Set<string> {
  const me = myCode.trim().toLowerCase();
  const out = new Set<string>();
  if (!me) return out;
  out.add(me);
  const byCode = new Map<string, DeptNode>();
  const parentOf = new Map<string, string | null>();
  for (const n of nodes) {
    const code = n.department_id.toLowerCase();
    byCode.set(code, n);
    parentOf.set(code, n.parent_department_id ? n.parent_department_id.toLowerCase() : null);
  }
  const root = byCode.has(me) ? me : [...byCode.values()].find((n) => (n.id || "").toLowerCase() === me)?.department_id.toLowerCase();
  if (!root) return out;
  for (const code of [root, ...descendantsOf(childrenMap(parentOf), root)]) {
    out.add(code);
    const id = byCode.get(code)?.id;
    if (id) out.add(id.toLowerCase());
  }
  return out;
}

export type ProjectAccess = { all: true } | { all: false; ids: Set<string> };

export function computeProjectAccess(input: AccessInput): ProjectAccess {
  if (input.scope === "GLOBAL") return { all: true };

  const ids = new Set<string>();
  const me = input.userId;
  const myDept = input.myDeptCode.trim().toLowerCase();
  const scope = input.deptScope ?? new Set(myDept ? [myDept] : []);

  for (const p of input.projects) {
    if (me && p.managerIds.includes(me)) {
      ids.add(p.id);
      continue;
    }
    if (input.assignedProjectIds.has(p.id)) {
      ids.add(p.id);
      continue;
    }
    if (input.scope !== "DEPT" || !myDept) continue;

    const depts = (
      p.departmentCodes.length
        ? p.departmentCodes
        : p.managerIds.map((m) => input.userDeptById.get(m) || "")
    )
      .map((d) => d.trim().toLowerCase())
      .filter(Boolean);
    if (depts.some((d) => scope.has(d))) ids.add(p.id);
  }
  return { all: false, ids };
}

export function hasProjectAccess(access: ProjectAccess, projectId: string): boolean {
  return access.all || access.ids.has(projectId);
}

/**
 * แปลงค่าแผนกที่เก็บแบบเก่า (UUID / รหัส / ชื่อ คั่นด้วยจุลภาค หรือ array) เป็นรหัสแผนก (Department.department_id)
 * ค่าที่จับคู่ไม่ได้ถูกตัดทิ้ง (คืนใน unmatched ให้รายงาน)
 */
export function resolveDepartmentCodes(
  raw: unknown,
  departments: { id: string; department_id: string; name?: string | null }[]
): { codes: string[]; unmatched: string[] } {
  const tokens = (Array.isArray(raw) ? raw : String(raw ?? "").split(","))
    .map((t) => String(t).trim())
    .filter(Boolean);
  const codes: string[] = [];
  const unmatched: string[] = [];
  for (const t of tokens) {
    const k = t.toLowerCase();
    const d = departments.find(
      (x) =>
        x.id.toLowerCase() === k ||
        x.department_id.toLowerCase() === k ||
        (x.name || "").toLowerCase() === k
    );
    if (d) {
      if (!codes.includes(d.department_id)) codes.push(d.department_id);
    } else {
      unmatched.push(t);
    }
  }
  return { codes, unmatched };
}
