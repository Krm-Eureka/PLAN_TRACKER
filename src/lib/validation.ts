import { LIMIT_REASON_MAX, QUOTA_HARD_MAX } from "@/constants/limits";
import { z } from "zod";
import { NextResponse } from "next/server";
import { formatDateYYYYMMDD } from "@/utils/date";
import { normalizeTaskStatus } from "@/constants/status";
import { MAX_ISSUE_DESCRIPTION_LENGTH } from "@/constants/issues";
import { LOG_ENTITIES, LOG_SOURCES } from "@/constants/audit";
import { ORG_LAYOUT_LIMIT, ORG_MAX_OPS, ORG_MAX_POSITIONS, ORG_NAME_MAX, ORG_NODE_TYPES, ORG_RANKS, ORG_REASON_MAX } from "@/constants/org";
import {
  TEMPLATE_DAYS_MAX,
  TEMPLATE_DESCRIPTION_MAX,
  TEMPLATE_NAME_MAX,
  TEMPLATE_PRIORITIES,
  TEMPLATE_PROJECT_TYPE_RE,
  TEMPLATE_TASK_DESCRIPTION_MAX,
  TEMPLATE_TASK_NAME_MAX,
} from "@/constants/projectTemplates";
import { TASK_TYPES } from "@/constants/taskTypes";
import { DEPENDENCY_CASCADE_MAX, DEPENDENCY_LAG_MAX, DEPENDENCY_LAG_MIN, DEPENDENCY_REASON_MAX, DEPENDENCY_TYPES } from "@/constants/taskDependencies";
import { sanitizePhaseTags } from "@/constants/phaseTags";
import { SAVED_VIEW_NAME_MAX, SAVED_VIEW_PAGES, SAVED_VIEW_QUERY_MAX, SAVED_VIEW_VISIBILITIES } from "@/constants/savedViews";
import { BASELINE_REASON_MAX } from "@/constants/baseline";

/**
 * ตรวจ payload ขาเข้า (zod) — แปลงค่าให้อยู่รูปแบบเดียวกันก่อนถึง logic
 *  - วันที่: รับ YYYY-MM-DD / DD/MM/YYYY / ISO → "YYYY-MM-DD" ("" = ไม่มีวันที่)
 *  - รายชื่อ id: รับ array หรือข้อความคั่นจุลภาค → ไม่ซ้ำ ตัดช่องว่าง
 * schema ใช้ .passthrough() เพื่อไม่ตัด field ที่ route อ่านเพิ่มเติม (ตรวจเฉพาะ field ที่รู้จัก)
 */
export const zDate = z.preprocess((v) => {
  if (v === null || v === undefined || v === "") return "";
  const s = formatDateYYYYMMDD(v as string);
  return s || "__invalid__";
}, z.string().refine((s) => s !== "__invalid__", "Invalid date"));

export const zIdList = z.preprocess((v) => {
  const arr = Array.isArray(v) ? v : String(v ?? "").split(",");
  return [...new Set(arr.map((x) => String(x).trim()).filter(Boolean))];
}, z.array(z.string().max(100)).max(50));

/** รายชื่อ id แบบเก็บใน DB เดิม (ข้อความคั่นจุลภาค) */
export const zIdCsv = zIdList.transform((a) => a.join(","));

export const zPercent = z.preprocess(
  (v) => (v === "" || v === null || v === undefined ? undefined : Number(v)),
  z.number().min(0, "Must be between 0 and 100").max(100, "Must be between 0 and 100").optional()
);
/** % แบบเก็บใน DB เดิม (string) */
export const zPercentStr = zPercent.transform((n) => (n === undefined ? undefined : String(Math.round(n))));

export const zTaskStatus = z.preprocess(
  (v) => (v === undefined ? undefined : normalizeTaskStatus(String(v ?? "")) ?? "__invalid__"),
  z.string().refine((s) => s !== "__invalid__", "Invalid status").optional()
);

export const zText = (max: number) =>
  z.preprocess((v) => (v === null ? "" : v), z.string().trim().max(max, `Longer than ${max} characters`));
export const zId = z.string().trim().min(1).max(100);
const zScope = z.enum(["GLOBAL", "DEPT", "OWNED", "NONE"]);

/** อ่าน JSON + ตรวจ schema; ผิด → ตอบ 400 พร้อมรายการช่องที่ผิด */
export async function parseJson<T extends z.ZodTypeAny>(
  req: Request,
  schema: T
): Promise<{ ok: true; data: z.infer<T> } | { ok: false; response: NextResponse }> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return { ok: false, response: NextResponse.json({ status: "error", message: "Invalid JSON" }, { status: 400 }) };
  }
  const r = schema.safeParse(raw);
  if (!r.success) {
    const errors = r.error.issues.map((i) => ({ field: i.path.join("."), message: i.message }));
    return {
      ok: false,
      response: NextResponse.json(
        {
          status: "error",
          message: `Invalid data: ${errors.map((e) => `${e.field || "body"} (${e.message})`).join(", ")}`,
          errors,
        },
        { status: 400 }
      ),
    };
  }
  return { ok: true, data: r.data };
}

/** อ่าน query string + ตรวจ schema; ผิด → ตอบ 400 */
export function parseQuery<T extends z.ZodTypeAny>(
  sp: URLSearchParams,
  schema: T
): { ok: true; data: z.infer<T> } | { ok: false; response: NextResponse } {
  const raw: Record<string, string> = {};
  for (const [k, v] of sp.entries()) if (v !== "") raw[k] = v;
  const r = schema.safeParse(raw);
  if (!r.success) {
    const errors = r.error.issues.map((i) => ({ field: i.path.join("."), message: i.message }));
    return {
      ok: false,
      response: NextResponse.json(
        { status: "error", message: `Invalid query: ${errors.map((e) => `${e.field || "query"} (${e.message})`).join(", ")}`, errors },
        { status: 400 }
      ),
    };
  }
  return { ok: true, data: r.data };
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------
export const taskPayload = z
  .object({
    project_id: zId.optional(),
    task_name: zText(300).optional(),
    description: zText(5000).optional(),
    assignee_id: zIdCsv.optional(),
    start_date: zDate.optional(),
    due_date: zDate.optional(),
    status: zTaskStatus,
    priority: zText(20).optional(),
    parent_task_id: z.string().max(100).nullable().optional(),
    percent_complete: zPercentStr,
    custom_data: z.record(z.string(), z.unknown()).nullable().optional(),
  })
  .passthrough();

export const taskCreatePayload = taskPayload.extend({
  project_id: zId,
  task_name: zText(300).refine((s) => s.length > 0, "Task name is required"),
});

export const taskStatusPayload = z
  .object({ task_id: zId, new_status: z.string().trim().min(1).max(40), task_name: z.string().optional() })
  .passthrough();

export const taskDatesPayload = z
  .object({
    task_id: zId,
    start_date: zDate.optional(),
    due_date: zDate.optional(),
    update_date: zDate.optional(),
    percent_complete: zPercentStr,
  })
  .passthrough();

export const taskReorderPayload = z.object({
  updates: z
    .array(
      z
        .object({ id: zId, task_order: z.union([z.string(), z.number()]).transform(String).optional() })
        .passthrough()
    )
    .max(1000),
});

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------
export const projectPayload = z
  .object({
    project_code: zText(40).optional(),
    project_name: zText(300).optional(),
    client_name: zText(200).optional(),
    customer_id: z.string().max(100).nullable().optional(),
    parent_project_id: z.string().max(100).nullable().optional(),
    manager_id: z.string().max(100).nullable().optional(),
    manager_ids: zIdList.optional(),
    start_date: zDate.optional(),
    end_date: zDate.optional(),
    status: zText(40).optional(),
    priority: zText(20).optional(),
    department: z.union([z.string().max(500), z.array(z.string().max(100)).max(30)]).optional(),
    departments: z.array(z.string().max(100)).max(30).optional(),
    project_email_update: zText(300).optional(),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Color must be #RRGGBB").optional().or(z.literal("")),
    progress: z.union([z.string().max(10), z.number()]).transform(String).optional(),
    custom_columns: z.record(z.string(), z.unknown()).nullable().optional(),
  })
  .passthrough();

export const projectCreatePayload = projectPayload.extend({
  project_code: zText(40).refine((s) => s.length > 0, "Project code is required"),
  project_name: zText(300).refine((s) => s.length > 0, "Project name is required"),
  /** สร้างงานจากเทมเพลตพร้อมโปรเจกต์ (เฟส 4b) — วันของงานนับจาก start_date */
  template_id: z.string().trim().min(1).max(100).nullish(),
});

// ---------------------------------------------------------------------------
// Issues
// ---------------------------------------------------------------------------
const zIssueType = z
  .preprocess((v) => (v === "" ? null : v), z.enum(["mechanical", "electrical", "program", "part", "customer", "other"]).nullable())
  .optional();
const zDelayDays = z
  .preprocess((v) => (v === "" || v === undefined ? undefined : v === null ? null : Number(v)), z.number().int().min(0, "Delay must be 0 or more").max(365).nullable())
  .optional();

export const issueCreatePayload = z
  .object({
    project_id: z.string().trim().max(100).optional(),
    project_code: z.string().trim().max(50).optional(),
    description: z.string().trim().min(1, "Describe the issue").max(MAX_ISSUE_DESCRIPTION_LENGTH),
    severity: z.enum(["normal", "impact", "stop"]).optional(),
    issue_type: zIssueType,
    estimated_delay_days: zDelayDays,
    task_id: z.string().trim().max(100).nullable().optional(),
  })
  .refine((b) => b.project_id || b.project_code, { message: "Choose a project", path: ["project_id"] });

export const issueUpdatePayload = z
  .object({
    status: z.string().trim().min(1, "Status is required").max(30).optional(),
    resolution_note: z.string().max(2000).optional(),
    issue_type: zIssueType,
    estimated_delay_days: zDelayDays,
    task_id: z.string().trim().max(100).nullable().optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), { message: "Nothing to update" });

// ---------------------------------------------------------------------------
// Customers / roles / users
// ---------------------------------------------------------------------------
export const customerPayload = z.object({
  name_en: zText(200).optional(),
  name_th: zText(200).optional(),
  short_name_en: zText(40).optional(),
  short_name_th: zText(40).optional(),
});

export const customerMergePayload = z.object({ into: zId });

export const roleCreatePayload = z.object({
  role_name: z.string().trim().min(1, "Enter a role name").max(50),
  view_scope: zScope.optional(),
  project_edit_scope: zScope.optional(),
  task_edit_scope: zScope.optional(),
  user_manage_scope: zScope.optional(),
});

export const roleUpdatePayload = roleCreatePayload.omit({ role_name: true }).extend({
  /** สวิตช์ "Manage project templates" (เฟส 4) */
  can_manage_templates: z.boolean().optional(),
});

export const userAccessPayload = z.object({
  role_system: z.string().trim().max(50).optional(),
  department_id: z.string().trim().max(100).optional(),
});

/** แก้โปรไฟล์ตัวเอง (PUT /api/users/[id]) — เฉพาะฟิลด์ที่อนุญาต */
export const userProfilePayload = z.object({
  name_th: zText(150).optional(),
  name_en: zText(150).optional(),
  nickname: zText(60).optional(),
  // ข้อมูลเดิมอาจมีหมายเหตุ เช่น "ต่อ 12" → จำกัดแค่ความยาวและห้ามอักขระควบคุม
  telephone: z
    .preprocess((v) => (v === null ? "" : v), z.string().trim().max(50).regex(/^[^\u0000-\u001f<>]*$/, "Invalid phone number"))
    .optional(),
  // รับ #RGB/#RRGGBB(AA) หรือชื่อสีตัวอักษรล้วน (ค่าที่มีอยู่เดิม) — ห้ามสัญลักษณ์อื่น
  color: z
    .preprocess((v) => (v === null ? "" : v), z.string().trim().regex(/^(#[0-9a-fA-F]{3,8}|[a-zA-Z]{1,30})?$/, "Invalid color"))
    .optional(),
});

export const notificationPrefsPayload = z.object({
  digest_email: z.boolean().optional(),
  digest_line: z.boolean().optional(),
});

// ---------------------------------------------------------------------------
// Plans / import
// ---------------------------------------------------------------------------
export const planPayload = z
  .object({
    start_date: zDate.optional(),
    location: zText(300).optional(),
    // จำนวนวันเต็มบวก 1–365 (เก็บเป็นข้อความตามคอลัมน์เดิม)
    duration_days: z.coerce.number().int("Duration must be a whole number of days").min(1, "Duration must be at least 1 day").max(365, "Duration must be at most 365 days").transform(String).optional(),
    project_id: z.string().max(100).nullable().optional(),
    plan_detail: zText(5000).optional(),
    task_id: z.string().max(100).nullable().optional(),
    start_time: z.string().max(10).optional(),
    end_time: z.string().max(10).optional(),
    companions: zIdCsv.optional(),
  })
  .passthrough();

/** คอมเมนต์ในงาน (POST /api/tasks/[id]/comments) */
export const commentPayload = z.object({
  content: z.string().trim().min(1, "Content is required").max(5000, "Comment too long (max 5000 characters)"),
  mentions: z
    .preprocess(
      (v) => (Array.isArray(v) ? [...new Set(v.map((x) => String(x).trim()).filter(Boolean))].slice(0, 20) : undefined),
      z.array(z.string().max(100)).optional()
    )
    .optional(),
});

/** เลื่อนตารางทั้งโปรเจกต์ (PUT /api/projects/reschedule) */
export const reschedulePayload = z
  .object({
    project_id: zId,
    mode: z.enum(["shift_days", "set_end_date", "on_hold"]),
    shift_days: z.preprocess(
      (v) => (v === "" || v === null || v === undefined ? undefined : Number(v)),
      z.number().int("shift_days must be a whole number").min(-3650).max(3650).optional()
    ),
    new_end_date: zDate.optional(),
  })
  .refine((b) => b.mode !== "shift_days" || (b.shift_days !== undefined && b.shift_days !== 0), {
    message: "shift_days must be a non-zero whole number",
    path: ["shift_days"],
  })
  .refine((b) => b.mode !== "set_end_date" || Boolean(b.new_end_date), {
    message: "new_end_date is required",
    path: ["new_end_date"],
  });

export const importPayload = z.object({
  apply: z.boolean().optional(),
  department: z.string().max(100).optional(),
  rows: z
    .array(
      z.object({
        code: z.string().max(40),
        name: z.string().max(300),
        customer: z.string().max(200).optional(),
        start: z.string().max(10).nullable().optional(),
        end: z.string().max(10).nullable().optional(),
      })
    )
    .min(1, "No rows")
    // เพดานจริงแอดมินตั้งได้ (quota.project_import_rows) — route ตรวจอีกชั้น
    .max(QUOTA_HARD_MAX.project_import_rows, `Up to ${QUOTA_HARD_MAX.project_import_rows} rows at a time`),
});

// ---------------------------------------------------------------------------
// Audit Trail
// ---------------------------------------------------------------------------
const zDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

/** ตัวกรองของ /api/admin/activity, /tail, /export */
export const auditFilterQuery = z.object({
  from: zDay.optional(),
  to: zDay.optional(),
  actor: zId.optional(),
  action: z.string().trim().max(100).optional(),
  entity: z.enum(LOG_ENTITIES).optional(),
  source: z.enum(LOG_SOURCES).optional(),
  project: zId.optional(),
  q: z.string().trim().max(200).optional(),
});

export const auditListQuery = auditFilterQuery.extend({
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const auditTailQuery = auditFilterQuery.extend({
  since: z.string().min(1).max(500),
});

export const auditExportQuery = auditFilterQuery.extend({
  format: z.enum(["csv", "xlsx"]).default("csv"),
});

export const auditHistoryQuery = z.object({
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

// ---------------------------------------------------------------------------
// ผังองค์กร
// ---------------------------------------------------------------------------
const zOrgName = z.string().trim().min(1, "Name is required").max(ORG_NAME_MAX, `Longer than ${ORG_NAME_MAX} characters`);
const zOrgColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a #RRGGBB color").nullable();
const zExpectedAt = z.string().max(40).nullish();
const zOrgCoord = z.number().finite().min(-ORG_LAYOUT_LIMIT).max(ORG_LAYOUT_LIMIT).nullable();

export const orgOp = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("create_node"),
    temp_id: z.string().startsWith("new:").max(60),
    name: zOrgName,
    node_type: z.enum(ORG_NODE_TYPES),
    parent: zId.nullable(),
    color: zOrgColor.optional(),
    head_user_id: zId.nullable().optional(),
  }),
  z.object({
    op: z.literal("update_node"),
    department_id: zId,
    expected_updated_at: zExpectedAt,
    name: zOrgName.optional(),
    node_type: z.enum(ORG_NODE_TYPES).optional(),
    color: zOrgColor.optional(),
    head_user_id: zId.nullable().optional(),
    sort_order: z.number().int().min(0).max(100_000).optional(),
  }),
  z.object({ op: z.literal("move_node"), department_id: zId, parent: zId.nullable(), expected_updated_at: zExpectedAt }),
  z.object({ op: z.literal("set_active"), department_id: zId, is_active: z.boolean(), expected_updated_at: zExpectedAt }),
  z.object({ op: z.literal("move_person"), user_id: zId, department_id: zId, expected_updated_at: zExpectedAt }),
  // ผังบุคลากร (แสดงผลเท่านั้น ไม่เกี่ยวกับสิทธิ์)
  z.object({ op: z.literal("set_rank"), user_id: zId, org_rank: z.enum(ORG_RANKS), expected_updated_at: zExpectedAt }),
  z.object({ op: z.literal("set_supervisor"), user_id: zId, supervisor_id: zId.nullable(), expected_updated_at: zExpectedAt }),
  z.object({
    op: z.literal("set_layout"),
    positions: z
      .array(z.object({ department_id: zId, x: zOrgCoord, y: zOrgCoord }))
      .min(1)
      .max(ORG_MAX_POSITIONS),
  }),
]);

export const orgChangeSetPayload = z.object({
  // เหตุผลไม่บังคับ (ว่าง = ไม่มีเหตุผล) — เก็บใน Log.reason ถ้ามี
  reason: z.string().trim().max(ORG_REASON_MAX, `Up to ${ORG_REASON_MAX} characters`).nullish(),
  ops: z.array(orgOp).min(1, "No changes").max(ORG_MAX_OPS, `Up to ${ORG_MAX_OPS} changes at a time`),
});

// ---------------------------------------------------------------------------
// Saved Views (เฟส 3)
// ---------------------------------------------------------------------------
const zViewName = z.string().trim().min(1, "Name is required").max(SAVED_VIEW_NAME_MAX, `Up to ${SAVED_VIEW_NAME_MAX} characters`);
const zViewQuery = z.string().max(SAVED_VIEW_QUERY_MAX, "Too many filters");
const zViewPage = z.enum(SAVED_VIEW_PAGES);
const zViewVisibility = z.enum(SAVED_VIEW_VISIBILITIES);

export const savedViewListQuery = z.object({ page: zViewPage });

export const savedViewCreatePayload = z.object({
  page: zViewPage,
  name: zViewName,
  query: zViewQuery,
  visibility: zViewVisibility.default("PRIVATE"),
  make_default: z.boolean().optional(),
});

export const savedViewUpdatePayload = z
  .object({ name: zViewName.optional(), query: zViewQuery.optional(), visibility: zViewVisibility.optional() })
  .refine((v) => v.name !== undefined || v.query !== undefined || v.visibility !== undefined, "Nothing to change");

export const savedViewDefaultPayload = z.object({ page: zViewPage, view_id: zId.nullable() });

// ---------------------------------------------------------------------------
// Project Templates (เฟส 4)
// ---------------------------------------------------------------------------
const zDays = (min: number) => z.number().int("Use whole days").min(min).max(TEMPLATE_DAYS_MAX, `Up to ${TEMPLATE_DAYS_MAX} days`);
const zOptText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);

export const templateTaskPayload = z.object({
  key: z.string().trim().min(1).max(100),
  parent_key: z.string().trim().min(1).max(100).nullish().transform((v) => v ?? null),
  task_name: z.string().trim().min(1, "Every task needs a name").max(TEMPLATE_TASK_NAME_MAX),
  description: zOptText(TEMPLATE_TASK_DESCRIPTION_MAX),
  priority: z.enum(TEMPLATE_PRIORITIES).nullish().transform((v) => v ?? null),
  task_type: z
    .enum(TASK_TYPES.map((t) => t.key) as [string, ...string[]])
    .nullish()
    .transform((v) => v ?? null),
  phase_tags: z
    .array(z.string().max(10))
    .max(20)
    .optional()
    .transform((v) => sanitizePhaseTags(v ?? [])),
  start_offset_days: zDays(0),
  duration_days: zDays(1),
});

export const templatePayload = z.object({
  name: z.string().trim().min(1, "Enter a template name").max(TEMPLATE_NAME_MAX),
  description: zOptText(TEMPLATE_DESCRIPTION_MAX),
  project_type: z
    .string()
    .trim()
    .toUpperCase()
    .regex(TEMPLATE_PROJECT_TYPE_RE, "Project type is 1–4 letters, e.g. M or MD")
    .nullish()
    .or(z.literal("").transform(() => null))
    .transform((v) => v || null),
  is_active: z.boolean().default(true),
  tasks: z
    .array(templateTaskPayload)
    // เพดานสูงสุดของระบบ — ค่าที่แอดมินตั้ง (quota.template_tasks) ตรวจใน projectTemplateService
    .max(QUOTA_HARD_MAX.template_tasks, `A template can have up to ${QUOTA_HARD_MAX.template_tasks} tasks (main tasks and subtasks together)`),
});

export const templateListQuery = z.object({ include_inactive: z.enum(["1", "0"]).optional() });

// เฟส 5: บันทึก baseline — เหตุผลบังคับเฉพาะ re-baseline (ตรวจใน baselineService เพราะต้องรู้เวอร์ชันปัจจุบัน)
export const baselinePayload = z.object({
  reason: z.string().trim().max(BASELINE_REASON_MAX, `Keep the reason under ${BASELINE_REASON_MAX} characters`).nullish(),
});

export const applyTemplatePayload = z.object({
  template_id: z.string().trim().min(1, "Choose a template").max(100),
  anchor_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").nullish(),
});

/** เฟส 6: ความสัมพันธ์ระหว่างงาน */
const zLag = z.number().int("Lag must be whole days").min(DEPENDENCY_LAG_MIN, `Lag must be at least ${DEPENDENCY_LAG_MIN} days`).max(DEPENDENCY_LAG_MAX, `Lag must be at most ${DEPENDENCY_LAG_MAX} days`);
export const dependencyCreatePayload = z.object({
  predecessor_id: zId,
  successor_id: zId,
  type: z.enum(DEPENDENCY_TYPES).default("FS"),
  lag_days: zLag.default(0),
});
export const dependencyUpdatePayload = z
  .object({
    type: z.enum(DEPENDENCY_TYPES).optional(),
    lag_days: zLag.optional(),
    expected_updated_at: z.string().max(40).nullish(),
  })
  .refine((v) => v.type !== undefined || v.lag_days !== undefined, "Nothing to change");
export const cascadePreviewPayload = z.object({
  task_id: zId,
  start_date: zDate.refine((s) => s !== "", "Start date is required"),
  due_date: zDate.refine((s) => s !== "", "Due date is required"),
  only: z.array(zId).max(DEPENDENCY_CASCADE_MAX).optional(),
});
export const cascadeApplyPayload = z.object({
  task_id: zId,
  only: z.array(zId).min(1, "Choose at least one task to shift").max(DEPENDENCY_CASCADE_MAX),
  signature: z.string().max(40_000),
  reason: z.string().trim().max(DEPENDENCY_REASON_MAX, `Keep the reason under ${DEPENDENCY_REASON_MAX} characters`).nullish(),
});

// ---------------------------------------------------------------------------
// Settings › Limits (Admin / Super Admin) — ช่วงค่าต่อกฎตรวจใน limitService (limitInputProblem)
// ---------------------------------------------------------------------------
export const limitUpdatePayload = z.object({
  value: z.coerce.number().int("Enter a whole number").min(0).max(1_000_000),
  window_sec: z.coerce.number().int().min(1).max(86_400).nullish(),
  reason: z.string().trim().max(LIMIT_REASON_MAX, `Keep the reason under ${LIMIT_REASON_MAX} characters`).nullish(),
});
export const limitResetPayload = z.object({
  reason: z.string().trim().max(LIMIT_REASON_MAX, `Keep the reason under ${LIMIT_REASON_MAX} characters`).nullish(),
});

// ---------------------------------------------------------------------------
// อีเมลจากแอป (Gmail ของผู้ใช้) — /api/mail/send
// ---------------------------------------------------------------------------
const zHeaderText = (max: number) =>
  z.string().max(max).refine((v) => !/[\r\n\0]/.test(v), "Must not contain line breaks").optional().nullable();

export const mailSendPayload = z.object({
  to: z.string().trim().min(1, "Missing recipients").max(2000),
  cc: zHeaderText(2000),
  subject: z.string().trim().min(1, "Missing subject").max(300).refine((v) => !/[\r\n\0]/.test(v), "Invalid subject"),
  htmlBody: z.string().min(1, "Missing email body").max(500_000, "Email body too large"),
  threadId: zHeaderText(200),
  inReplyTo: zHeaderText(2000),
  references: zHeaderText(2000),
  // ~10 MB (Gmail จำกัด 25 MB ต่อฉบับ) — ตรวจรูปแบบ base64/PDF ใน route
  pdfBase64: z.string().max(14_000_000, "Attachment too large").optional().nullable(),
  pdfFilename: z.string().max(200).optional().nullable(),
});

/** PUT /api/notifications — อ่านทีละรายการ หรือทั้งหมด */
export const notificationReadPayload = z
  .object({
    notification_id: z.string().trim().min(1).max(100).optional(),
    mark_all: z.boolean().optional(),
  })
  .refine((v) => v.mark_all === true || Boolean(v.notification_id), "Send notification_id or mark_all");

/** POST /api/chat/spaces/create — ผู้รับจาก People API (people/…) หรือ Chat (users/…) */
export const chatSpaceCreatePayload = z.object({
  targetUser: z.string().trim().max(200).regex(/^(people|users)\/[A-Za-z0-9._-]+$/, "Invalid targetUser"),
});

/** GET /api/calendar/events?year=&month= */
export const calendarEventsQuery = z.object({
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  month: z.coerce.number().int().min(1).max(12).optional(),
});
