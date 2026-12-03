/**
 * แปลงค่าตัวกรองกับข้อความใน URL (pure) — ใช้กับตัวกรองที่เลือกได้หลายค่า / เปิดปิด
 */

/** "a,b" → ["a","b"] (ตัดค่าว่าง/ซ้ำ, เก็บเฉพาะค่าที่อนุญาตถ้าระบุ) */
export function parseList(raw: string | null | undefined, allowed?: readonly string[]): string[] {
  const out: string[] = [];
  for (const part of String(raw || "").split(",")) {
    const v = part.trim();
    if (!v || out.includes(v)) continue;
    if (allowed && !allowed.includes(v)) continue;
    out.push(v);
  }
  return out;
}

/** ["b","a"] → "a,b" (เรียงให้คงที่ เพื่อให้ saved view เทียบกันได้) */
export function formatList(values: Iterable<string>): string {
  return [...new Set(values)].filter(Boolean).sort().join(",");
}

/** ค่าเปิด/ปิดที่มีค่าเริ่มต้น: "1" / "0" / ไม่ระบุ = ใช้ค่าเริ่มต้น */
export function parseFlag(raw: string | null | undefined, fallback: boolean): boolean {
  if (raw === "1") return true;
  if (raw === "0") return false;
  return fallback;
}

/** เก็บเฉพาะเมื่อไม่ใช่ค่าเริ่มต้น */
export function formatFlag(value: boolean, fallback: boolean): string {
  return value === fallback ? "" : value ? "1" : "0";
}

/** ค่าจากรายการที่กำหนด (ไม่งั้นค่าเริ่มต้น) */
export function parseChoice<T extends string>(raw: string | null | undefined, choices: readonly T[], fallback: T): T {
  return (choices as readonly string[]).includes(String(raw)) ? (raw as T) : fallback;
}
