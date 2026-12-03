import { ORG_NODE_LABEL, ORG_NODE_RANK, isOrgNodeType } from "@/constants/org";
import { wouldCreateCycle } from "@/utils/graph";
import type { OrgNode } from "@/utils/orgChanges";

/**
 * จัดตำแหน่งผังองค์กรบน canvas (pure)
 *  - จัดอัตโนมัติแบบต้นไม้จากบนลงล่าง: ใบเรียงซ้ายไปขวา แม่อยู่กึ่งกลางเหนือลูก
 *  - หน่วยระดับบนสุดหลายต้นวางเรียงกัน และตัดขึ้นแถวใหม่เมื่อเกิน ORG_ROW_SLOTS ช่อง
 *  - กล่องที่มีตำแหน่งบันทึกไว้ (layout_x/y) ใช้ตำแหน่งนั้น
 *  - กล่องที่ยังไม่มีตำแหน่ง แต่แม่ถูกจัดเอง → วางตามระยะห่างจากแม่แบบอัตโนมัติ (ไม่หลุดไปไกล)
 */

export const ORG_BOX = { width: 240, height: 104, gapX: 40, gapY: 90 } as const;
/** ความกว้างสูงสุดของหนึ่งแถว (จำนวนกล่อง) ก่อนตัดหน่วยระดับบนสุดขึ้นแถวใหม่ */
export const ORG_ROW_SLOTS = 6;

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
  const seen = new Set<string>();

  // จัดต้นไม้ย่อยหนึ่งต้นในพิกัดของตัวเอง (หน่วย = ช่อง / ชั้น) แล้วค่อยนำไปวางในแถว
  const layoutTree = (root: LayoutNode) => {
    const local = new Map<string, { slot: number; depth: number }>();
    let nextLeaf = 0;
    let maxDepth = 0;
    const place = (n: LayoutNode, depth: number): number => {
      seen.add(n.department_id);
      maxDepth = Math.max(maxDepth, depth);
      const children = (kids.get(n.department_id) ?? []).filter((c) => !seen.has(c.department_id));
      let slot: number;
      if (!children.length) slot = nextLeaf++;
      else {
        const slots = children.map((c) => place(c, depth + 1));
        slot = (slots[0] + slots[slots.length - 1]) / 2;
      }
      local.set(n.department_id, { slot, depth });
      return slot;
    };
    place(root, 0);
    return { local, width: nextLeaf, height: maxDepth + 1 };
  };

  // กล่องที่อยู่ในวงวน (ไม่มีทางไปถึงจากราก) → นับเป็นรากเพิ่ม
  const trees: ReturnType<typeof layoutTree>[] = [];
  for (const root of kids.get(null) ?? []) trees.push(layoutTree(root));
  for (const n of [...nodes].sort(byOrder)) if (!seen.has(n.department_id)) trees.push(layoutTree(n));

  // หน่วยระดับบนสุดตัดขึ้นแถวใหม่ เมื่อแถวเต็ม ORG_ROW_SLOTS ช่อง (ต้นไม้ที่กว้างกว่านั้นได้แถวของตัวเอง)
  let col = 0;
  let rowTop = 0;
  let rowHeight = 0;
  for (const t of trees) {
    if (col > 0 && col + t.width > ORG_ROW_SLOTS) {
      rowTop += rowHeight + 1;
      col = 0;
      rowHeight = 0;
    }
    for (const [id, { slot, depth }] of t.local) out.set(id, { x: (col + slot) * stepX, y: (rowTop + depth) * stepY });
    col += t.width;
    rowHeight = Math.max(rowHeight, t.height);
  }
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
