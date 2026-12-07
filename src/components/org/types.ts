import type { OrgNodeType, OrgRank } from "@/constants/org";
import type { OrgState } from "@/utils/orgChanges";

/** ผังจาก GET /api/org (ตรงกับ OrgView ใน src/lib/orgService.ts) */
export type OrgViewNode = {
  department_id: string;
  name: string;
  parent_department_id: string | null;
  node_type: OrgNodeType;
  head_user_id: string | null;
  sort_order: number;
  color: string | null;
  is_active: boolean;
  updated_at: string | null;
  layout_x: number | null;
  layout_y: number | null;
  division_name: string | null;
  stats: { people: number; active_projects: number; ranks: Record<OrgRank, number> };
};

export type OrgViewPerson = {
  id: string;
  name_en: string;
  name_th: string;
  nickname: string | null;
  position: string | null;
  department_id: string | null;
  color: string | null;
  active: boolean;
  /** ผังบุคลากร (แสดงผลเท่านั้น) */
  org_rank: OrgRank;
  supervisor_id: string | null;
  updated_at: string;
};

export type OrgViewData = {
  nodes: OrgViewNode[];
  people: OrgViewPerson[];
  projectLinks: Record<string, number>;
  can_edit: boolean;
};

export const personDisplayName = (p: Pick<OrgViewPerson, "name_en" | "name_th" | "nickname" | "id">) =>
  p.name_en || p.name_th || p.nickname || p.id;

/** OrgView → OrgState (รูปแบบที่ใช้ตรวจกติกา) */
export function toOrgState(view: OrgViewData): OrgState {
  return {
    nodes: view.nodes.map((n) => ({
      department_id: n.department_id,
      name: n.name,
      parent_department_id: n.parent_department_id,
      node_type: n.node_type,
      head_user_id: n.head_user_id,
      sort_order: n.sort_order,
      color: n.color,
      is_active: n.is_active,
      layout_x: n.layout_x,
      layout_y: n.layout_y,
      updated_at: n.updated_at,
    })),
    people: view.people.map((p) => ({
      id: p.id,
      name: personDisplayName(p),
      department_id: p.department_id,
      active: p.active,
      org_rank: p.org_rank,
      supervisor_id: p.supervisor_id,
      updated_at: p.updated_at,
    })),
    projectLinks: view.projectLinks,
  };
}
