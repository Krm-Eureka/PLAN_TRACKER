import { z } from "zod";
import { NextResponse } from "next/server";
import { formatDateYYYYMMDD } from "@/utils/date";
import { normalizeTaskStatus } from "@/constants/status";

/**
 * ตัวช่วยตรวจ payload ขาเข้า (zod) — แปลงค่าให้อยู่รูปแบบเดียวกันก่อนถึง logic
 *  - วันที่: รับ YYYY-MM-DD / DD/MM/YYYY / ISO → "YYYY-MM-DD" ("" = ไม่มีวันที่)
 *  - รายชื่อ id: รับ array หรือข้อความคั่นจุลภาค → string[] ไม่ซ้ำ
 */
export const zDate = z.preprocess((v) => {
  if (v === null || v === undefined || v === "") return "";
  const s = formatDateYYYYMMDD(v as string);
  return s || "__invalid__";
}, z.string().refine((s) => s !== "__invalid__", "รูปแบบวันที่ไม่ถูกต้อง"));

export const zIdList = z.preprocess((v) => {
  const arr = Array.isArray(v) ? v : String(v ?? "").split(",");
  return [...new Set(arr.map((x) => String(x).trim()).filter(Boolean))];
}, z.array(z.string().max(100)).max(50));

export const zPercent = z.preprocess(
  (v) => (v === "" || v === null || v === undefined ? undefined : Number(v)),
  z.number().min(0).max(100).optional()
);

export const zTaskStatus = z.preprocess(
  (v) => (v === undefined ? undefined : normalizeTaskStatus(String(v ?? "")) ?? "__invalid__"),
  z.string().refine((s) => s !== "__invalid__", "สถานะไม่ถูกต้อง").optional()
);

export const zText = (max: number) => z.preprocess((v) => (v === null ? "" : v), z.string().trim().max(max));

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
    return {
      ok: false,
      response: NextResponse.json(
        {
          status: "error",
          message: "ข้อมูลไม่ถูกต้อง",
          errors: r.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
        },
        { status: 400 }
      ),
    };
  }
  return { ok: true, data: r.data };
}

/** schema ของ payload สร้าง/แก้ task (ชื่อ field เดิม เพื่อไม่ต้องแก้ client) */
export const taskPayload = z
  .object({
    project_id: z.string().max(100).optional(),
    task_name: zText(300).optional(),
    description: zText(5000).optional(),
    assignee_id: zIdList.optional(),
    start_date: zDate.optional(),
    due_date: zDate.optional(),
    status: zTaskStatus,
    priority: zText(20).optional(),
    parent_task_id: z.string().max(100).nullable().optional(),
    percent_complete: zPercent,
    custom_data: z.record(z.unknown()).optional(),
  })
  .passthrough();

/** schema ของ payload แจ้งปัญหา */
export const issueCreatePayload = z.object({
  project_id: z.string().trim().min(1).max(100).optional(),
  project_code: z.string().trim().max(50).optional(),
  description: z.string().trim().min(1, "ต้องมีรายละเอียดปัญหา").max(2000),
  severity: z.enum(["normal", "impact", "stop"]).optional(),
});
