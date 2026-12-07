import { google } from "googleapis";

/**
 * googleapis ที่ตั้ง timeout ไว้แล้ว — ใช้ตัวนี้แทน `import { google } from "googleapis"`
 * กัน request ไป Google ค้างจนหมดเวลา function (Gmail แนบ PDF ได้ ~10 MB จึงให้ 30 วินาที)
 */
export const GOOGLE_API_TIMEOUT_MS = 30_000;
google.options({ timeout: GOOGLE_API_TIMEOUT_MS });

export { google };
