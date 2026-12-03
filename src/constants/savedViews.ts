/**
 * Saved Views (เฟส 3): หน้าที่บันทึก view ได้ และ key ใน URL ที่ view เก็บได้ของแต่ละหน้า
 * ไม่เก็บวันที่แบบตายตัว (สัปดาห์ / ช่วงวันที่) และเลขหน้า — view ต้องใช้ได้ทุกวัน
 */
export const SAVED_VIEW_PAGES = ["projects", "tasks", "issues", "timeline", "calendar", "activity"] as const;
export type SavedViewPage = (typeof SAVED_VIEW_PAGES)[number];

export const SAVED_VIEW_CONFIG: Record<SavedViewPage, { path: string; label: string; keys: readonly string[] }> = {
  projects: { path: "/projects", label: "Projects", keys: ["scope", "search", "status", "sort", "view", "dept_filter", "baseline"] },
  tasks: { path: "/tasks", label: "Tasks", keys: ["view", "q", "status", "mine"] },
  issues: { path: "/issues", label: "Issue Log", keys: ["status", "q"] },
  timeline: { path: "/timeline", label: "Timeline", keys: ["range", "status", "q"] },
  calendar: { path: "/weekly", label: "Team Calendar", keys: ["view", "team", "q", "assignee", "cat", "type", "keydays", "layers"] },
  activity: { path: "/settings", label: "Activity log", keys: ["actor", "action", "entity", "source", "q"] },
};

export const SAVED_VIEW_VISIBILITIES = ["PRIVATE", "ORG"] as const;
export type SavedViewVisibility = (typeof SAVED_VIEW_VISIBILITIES)[number];

/** พารามิเตอร์ใน URL: id ของ view ที่ใช้อยู่ หรือ "none" = ล้างตัวกรองแล้ว (ไม่ใช้ view เริ่มต้น) */
export const SAVED_VIEW_PARAM = "sv";
export const SAVED_VIEW_NONE = "none";

export const SAVED_VIEW_NAME_MAX = 60;
export const SAVED_VIEW_QUERY_MAX = 2000;
export const SAVED_VIEW_VALUE_MAX = 200;
/** view ส่วนตัวต่อคนต่อหน้า / view ที่แชร์ต่อหน้า */
export const SAVED_VIEW_PRIVATE_LIMIT = 30;
export const SAVED_VIEW_ORG_LIMIT = 50;

export const isSavedViewPage = (v: unknown): v is SavedViewPage => typeof v === "string" && (SAVED_VIEW_PAGES as readonly string[]).includes(v);

/** รูปแบบข้อมูลที่ API ส่งให้หน้าเว็บ */
export type SavedViewDto = {
  id: string;
  page: SavedViewPage;
  name: string;
  query: string;
  visibility: SavedViewVisibility;
  owner_id: string;
  owner_name: string;
  is_mine: boolean;
  can_edit: boolean;
  updated_at: string;
};

export type SavedViewList = { views: SavedViewDto[]; default_id: string | null; can_share: boolean };
