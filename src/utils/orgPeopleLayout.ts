import { ORG_RANK_ORDER, type OrgRank } from "@/constants/org";
import type { PeopleTree } from "@/utils/orgPeople";

/**
 * จัดผังบุคลากรในแผนก (pure)
 *  - หัวหน้า (Manager / Asst / TL) เรียงเป็นต้นไม้จากบนลงล่าง แถวผูกกับระดับ (ข้ามระดับแล้วแถวยังตรงกัน)
 *  - Member ใต้หัวหน้าคนเดียวกัน เรียงเป็นคอลัมน์แนวตั้งทางซ้ายของบล็อก + เส้นแกน (bus) ด้านซ้าย
 *    ไม่มีเส้นจาก Member ไป Member — ทุกคนต่อจากหัวหน้าคนเดียวกัน
 *  - Member ที่ยังไม่มีหัวหน้า รวมเป็นคอลัมน์ "No supervisor" ทางขวาสุด
 */

export const PEOPLE_BOX = { width: 240, height: 68, memberWidth: 220, memberHeight: 52, gapX: 40, rowGap: 64, memberGap: 10, busIndent: 22 } as const;
/** id ของกล่องหัวคอลัมน์ "No supervisor" */
export const UNASSIGNED_HEADER_ID = "__unassigned__";

export type PeopleLayoutEdge =
  | { kind: "step"; source: string; target: string }
  /** เส้นแกนซ้าย: ลงจากกลางล่างของหัวหน้า → ไปที่ busX → ลงถึงการ์ด → เข้าด้านซ้ายการ์ด */
  | { kind: "bus"; source: string; target: string; busX: number };

export type PeopleLayout = {
  positions: Map<string, { x: number; y: number; width: number; height: number }>;
  edges: PeopleLayoutEdge[];
  /** หัวหน้า → จำนวน Member ที่ถูกยุบซ่อน */
  hiddenMembers: Map<string, number>;
  /** หัวหน้า → จำนวน Member ทั้งหมด (ไว้แสดงปุ่มยุบ/ขยาย) */
  memberCount: Map<string, number>;
  /** Member ที่ไม่มีหัวหน้า */
  unassigned: string[];
  width: number;
  height: number;
};

type Ranked = { org_rank: OrgRank };

const rowY = (rank: OrgRank) => ORG_RANK_ORDER[rank] * (PEOPLE_BOX.height + PEOPLE_BOX.rowGap);

export function layoutPeople(tree: PeopleTree, people: ReadonlyMap<string, Ranked>, collapsed: ReadonlySet<string> = new Set()): PeopleLayout {
  const B = PEOPLE_BOX;
  const rankOf = (id: string): OrgRank => people.get(id)?.org_rank ?? "MEMBER";
  const kidsOf = (id: string) => tree.children.get(id) ?? [];
  const isMember = (id: string) => rankOf(id) === "MEMBER" && kidsOf(id).length === 0;
  const positions: PeopleLayout["positions"] = new Map();
  const edges: PeopleLayoutEdge[] = [];
  const hiddenMembers = new Map<string, number>();
  const memberCount = new Map<string, number>();
  const memberColWidth = B.busIndent + B.memberWidth;

  // ความกว้างของบล็อก (คำนวณครั้งเดียว กันวน)
  const widthCache = new Map<string, number>();
  const blockWidth = (id: string, seen = new Set<string>()): number => {
    const cached = widthCache.get(id);
    if (cached !== undefined) return cached;
    if (seen.has(id)) return B.width;
    seen.add(id);
    const kids = kidsOf(id);
    const members = kids.filter(isMember);
    const leaders = kids.filter((k) => !isMember(k));
    const showMembers = members.length > 0 && !collapsed.has(id);
    let w = showMembers ? memberColWidth : 0;
    if (leaders.length) w += (showMembers ? B.gapX : 0) + leaders.reduce((s, k, i) => s + blockWidth(k, seen) + (i ? B.gapX : 0), 0);
    const out = Math.max(B.width, w);
    widthCache.set(id, out);
    return out;
  };

  const place = (id: string, left: number, seen = new Set<string>()) => {
    if (seen.has(id)) return;
    seen.add(id);
    const w = blockWidth(id);
    const y = rowY(rankOf(id));
    const x = left + (w - B.width) / 2;
    positions.set(id, { x, y, width: B.width, height: B.height });

    const kids = kidsOf(id);
    const members = kids.filter(isMember);
    const leaders = kids.filter((k) => !isMember(k));
    if (members.length) memberCount.set(id, members.length);
    const showMembers = members.length > 0 && !collapsed.has(id);
    if (members.length && !showMembers) hiddenMembers.set(id, members.length);

    // ความกว้างจริงของลูกทั้งหมด → จัดกึ่งกลางใต้หัวหน้า (บล็อกอาจกว้างเพราะการ์ดหัวหน้าเอง)
    const inner = (showMembers ? memberColWidth : 0) + leaders.reduce((s, k, i) => s + blockWidth(k) + (i || showMembers ? B.gapX : 0), 0);
    let cursor = left + Math.max(0, (w - inner) / 2);
    if (showMembers) {
      const busX = cursor + B.busIndent / 2;
      let my = y + B.height + B.rowGap / 2 + B.memberGap;
      for (const m of members) {
        positions.set(m, { x: cursor + B.busIndent, y: my, width: B.memberWidth, height: B.memberHeight });
        edges.push({ kind: "bus", source: id, target: m, busX });
        my += B.memberHeight + B.memberGap;
      }
      cursor += memberColWidth + B.gapX;
    }
    for (const k of leaders) {
      place(k, cursor, seen);
      edges.push({ kind: "step", source: id, target: k });
      cursor += blockWidth(k) + B.gapX;
    }
  };

  const unassigned = tree.roots.filter(isMember);
  let cursor = 0;
  const seen = new Set<string>();
  for (const r of tree.roots.filter((id) => !isMember(id))) {
    place(r, cursor, seen);
    cursor += blockWidth(r) + B.gapX;
  }
  if (unassigned.length) {
    positions.set(UNASSIGNED_HEADER_ID, { x: cursor, y: 0, width: B.memberWidth, height: B.memberHeight });
    let y = B.memberHeight + B.memberGap * 2;
    for (const m of unassigned) {
      positions.set(m, { x: cursor, y, width: B.memberWidth, height: B.memberHeight });
      y += B.memberHeight + B.memberGap;
    }
    cursor += B.memberWidth + B.gapX;
  }

  let width = 0;
  let height = 0;
  for (const p of positions.values()) {
    width = Math.max(width, p.x + p.width);
    height = Math.max(height, p.y + p.height);
  }
  return { positions, edges, hiddenMembers, memberCount, unassigned, width, height };
}

/** path SVG ของเส้นแกนซ้าย (ใช้ใน BusEdge) — จุดเริ่ม: กลางล่างของหัวหน้า, จุดจบ: กลางซ้ายของการ์ด */
export function busPath(sx: number, sy: number, busX: number, tx: number, ty: number): string {
  const elbow = sy + PEOPLE_BOX.rowGap / 4;
  return `M ${sx} ${sy} V ${elbow} H ${busX} V ${ty} H ${tx}`;
}
