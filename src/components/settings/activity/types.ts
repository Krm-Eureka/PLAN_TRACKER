/** ชนิดข้อมูลของหน้า Activity log (ตรงกับ AuditRow ของ src/lib/auditLogService.ts) */
export type ActivityRow = {
  id: string;
  created_at: string;
  action: string | null;
  project_id: string | null;
  project_name: string | null;
  user_name: string | null;
  user_email: string | null;
  actor_id: string | null;
  entity_type: string | null;
  entity_id: string | null;
  details: unknown;
  source: string | null;
};

export const ACTIVITY_FILTER_KEYS = ["from", "to", "actor", "action", "entity", "source", "q"] as const;
export type ActivityFilterKey = (typeof ACTIVITY_FILTER_KEYS)[number];
export type ActivityFilters = Record<ActivityFilterKey, string>;

export type ActivityFilterOptions = {
  actions: { action: string; count: number }[];
  actors: { id: string; name: string }[];
};
