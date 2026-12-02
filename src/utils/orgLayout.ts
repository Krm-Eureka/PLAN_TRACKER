import { ORG_NODE_LABEL, ORG_NODE_RANK, isOrgNodeType } from "@/constants/org";
import { wouldCreateCycle } from "@/utils/graph";
import type { OrgNode } from "@/utils/orgChanges";

/**
 * จัดตำแหน่งผังองค์กรบน canvas (pure)
 *  - จัดอัตโนมัติแบบต้นไม้จากบนลงล่าง: ใบเรียงซ้ายไปขวา แม่อยู่กึ่งกลางเหนือลูก
 *  - กล่องที่มีตำแหน่งบันทึกไว้ (layout_x/y) ใช้ตำแหน่งนั้น
 *  - กล่องที่ยังไม่มีตำแหน่ง แต่แม่ถูกจัดเอง → วางตามระยะห่างจากแม่แบบอัตโนมัติ (ไม่หลุดไปไกล)
 */

export const ORG_BOX = { width: 240, height: 104, gapX: 40, gapY: 90 } as const;

export type XY = { x: number; y: number };
type LayoutNode = Pick<OrgNode, "department_id" | "name" | "parent_department_id" | "sort_order"> &
  Partial<Pick<OrgNode, "layout_x" | "layout_y">>;

const byOrder = (a: LayoutNode, b: LayoutNode) => a.sort_order - b.sort_order || a.name.localeCompare(b.name);

/** ตำแหน่งอัตโนมัติของทุกกล่อง (มุมซ้ายบน) — ข้อมูลมีวงวนก็ไม่พัง */
export function autoLayout(nodes: readonly LayoutNode[]): Map<string, XY> {
  const ids = new Set(nodes.map((n) => n.department_id));
  const kids = new Map<string | null, LayoutNode[]>();
  for (const n of nodes) {
    const key = n.parent_department_id && ids.has(n.parent_department_id) && n.parent_department_id !== n.department_id ? n.parent_department_id : null;
    kids.set(key, [...(kids.get(key) ?? []), n]);
  }
  for (const list of kids.values()) list.sort(byOrder);

  const out = new Map<string, XY>();
  const stepX = ORG_BOX.width + ORG_BOX.gapX;
  const stepY = ORG_BOX.height + ORG_BOX.gapY;
  let nextLeaf = 0;

  // คืนค่า x กึ่งกลางของกล่องนี้ (หน่วย = ช่อง)
  const place = (n: LayoutNode, depth: number, seen: Set<string>): number => {
    seen.add(n.department_id);
    const children = (kids.get(n.department_id) ?? []).filter((c) => !seen.has(c.department_id));
    let slot: number;
    if (!children.length) slot = nextLeaf++;
    else {
      const slots = children.map((c) => place(c, depth + 1, seen));
      slot = (slots[0] + slots[slots.length - 1]) / 2;
    }
    out.set(n.department_id, { x: slot * stepX, y: depth * stepY });
    return slot;
  };

  const seen = new Set<string>();
  for (const root of kids.get(null) ?? []) place(root, 0, seen);
  // กล่องที่อยู่ในวงวน (ไม่มีทางไปถึงจากราก) → วางเป็นรากเพิ่ม
  for (const n of [...nodes].sort(byOrder)) if (!seen.has(n.department_id)) place(n, 0, seen);
  return out;
}

const hasSaved = (n: LayoutNode) => typeof n.layout_x === "number" && typeof n.layout_y === "number";

/** ตำแหน่งที่ใช้แสดงจริง: ที่บันทึกไว้ก่อน ไม่งั้นอัตโนมัติ (อิงแม่ถ้าแม่ถูกจัดเอง) */
export function resolveLayout(nodes: readonly LayoutNode[]): Map<string, XY> {
  const auto = autoLayout(nodes);
  const byId = new Map(nodes.map((n) => [n.department_id, n]));
  const out = new Map<string, XY>();

  const resolve = (id: string, guard: Set<string>): XY => {
    const done = out.get(id);
    if (done) return done;
    const n = byId.get(id)!;
    const a = auto.get(id) ?? { x: 0, y: 0 };
    let pos: XY = a;
    if (hasSaved(n)) pos = { x: n.layout_x as number, y: n.layout_y as number };
    else if (n.parent_department_id && byId.has(n.parent_department_id) && !guard.has(n.parent_department_id)) {
      guard.add(id);
      const parentPos = resolve(n.parent_department_id, guard);
      const parentAuto = auto.get(n.parent_department_id) ?? a;
      pos = { x: parentPos.x + (a.x - parentAuto.x), y: parentPos.y + (a.y - parentAuto.y) };
    }
    out.set(id, pos);
    return pos;
  };
  for (const n of nodes) resolve(n.department_id, new Set());
  return out;
}

type ConnectNode = Pick<OrgNode, "department_id" | "name" | "parent_department_id" | "node_type" | "is_active">;

/**
 * ลากเส้นจาก parent → child บน canvas ได้หรือไม่ (ตรวจเฉพาะสิ่งที่เส้นนี้เปลี่ยน)
 * คืนข้อความเหตุผลถ้าไม่ได้ หรือ null ถ้าได้ — กติกาทั้งผังยังตรวจซ้ำใน draft และ server
 */
export function connectionProblem(nodes: readonly ConnectNode[], parentId: string, childId: string): string | null {
  const byId = new Map(nodes.map((n) => [n.department_id, n]));
  const parent = byId.get(parentId);
  const child = byId.get(childId);
  if (!parent || !child) return "Unit not found";
  if (parentId === childId) return "A unit cannot be inside itself";
  if (child.parent_department_id === parentId) return "Already connected";
  const parentOf = new Map(nodes.map((n) => [n.department_id, n.parent_department_id]));
  if (wouldCreateCycle(parentOf, childId, parentId)) return `${parent.name} is already inside ${child.name}`;
  if (child.node_type === "COMPANY") return "The company must be at the top";
  if (isOrgNodeType(parent.node_type) && isOrgNodeType(child.node_type) && ORG_NODE_RANK[parent.node_type] > ORG_NODE_RANK[child.node_type]) {
    return `A ${ORG_NODE_LABEL[child.node_type]} cannot be inside a ${ORG_NODE_LABEL[parent.node_type]}`;
  }
  if (!parent.is_active && child.is_active) return `${parent.name} is turned off`;
  return null;
}
