import { personInitials } from "@/utils/personName";

/** Avatar วงกลม: อักษรย่อชื่อบนสีของผู้ใช้ (User.color) — ยังไม่มีรูปโปรไฟล์ */
export function PersonAvatar({ name, color, size = 40, ring = false }: { name: string; color: string | null; size?: number; ring?: boolean }) {
  return (
    <span
      aria-hidden
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-bold text-white ${ring ? "ring-2 ring-white/70" : ""}`}
      style={{ width: size, height: size, background: color || "#64748b", fontSize: Math.round(size * 0.36) }}
    >
      {personInitials(name)}
    </span>
  );
}
