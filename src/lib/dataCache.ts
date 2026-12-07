import { revalidateTag } from "next/cache";

/**
 * tag ของ unstable_cache ฝั่ง server (src/services/serverApi.ts, src/lib/dashboardService.ts)
 * เรียก invalidateDataCache() หลังเขียนข้อมูล เพื่อให้ Dashboard / หน้าอื่นที่อ่านจาก cache เห็นข้อมูลใหม่ทันที
 * (ไม่ต้องรอ revalidate 30–300 วินาที)
 */
export const DATA_CACHE_TAGS = ["projects", "tasks", "plans", "users", "departments"] as const;
export type DataCacheTag = (typeof DATA_CACHE_TAGS)[number];

export function invalidateDataCache(...tags: DataCacheTag[]): void {
  for (const tag of new Set(tags)) {
    try {
      // expire: 0 = ครั้งต่อไปอ่านจาก DB ใหม่ (ผู้ใช้เห็นสิ่งที่ตัวเองเพิ่งแก้)
      revalidateTag(tag, { expire: 0 });
    } catch {
      // นอก request ของ Next (สคริปต์ / เทสต์) — ไม่มี cache ให้ล้าง
    }
  }
}
