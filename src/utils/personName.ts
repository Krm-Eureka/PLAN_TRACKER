type PersonLike = {
  name_en?: string | null;
  name_th?: string | null;
  nickname?: string | null;
  email?: string | null;
};

const TITLES = /^(?:(?:mr|mrs|ms|miss|dr)\.\s*|(?:mr|mrs|ms|miss|dr)\s+|(?:นางสาว|นาง|นาย|น\.ส\.)\s*)/i;

/**
 * Short display name: first name + first letter of the surname, e.g. "Witsarut K."
 * Prefers the English name, then Thai, then nickname, then the email's local part.
 */
export function shortPersonName(u: PersonLike | null | undefined): string {
  if (!u) return "";
  for (const raw of [u.name_en, u.name_th]) {
    const name = String(raw || "").trim().replace(TITLES, "");
    if (!name) continue;
    const [first, ...rest] = name.split(/\s+/);
    const last = rest.find(Boolean);
    if (!last) return first;
    const initial = Array.from(last)[0] || "";
    return `${first} ${initial.toUpperCase()}.`;
  }
  return String(u.nickname || "").trim() || String(u.email || "").split("@")[0];
}

/**
 * อักษรย่อสำหรับ Avatar (สูงสุด 2 ตัว) เช่น "Witsarut Kong" → "WK", "วิศรุต" → "วิ"
 * ตัดคำนำหน้า (Mr./นาย ...) ออกก่อน; ไม่มีชื่อ = "?"
 */
export function personInitials(name: string | null | undefined): string {
  const clean = String(name || "").trim().replace(TITLES, "");
  if (!clean) return "?";
  const words = clean.split(/\s+/).filter(Boolean);
  const first = (w: string) => Array.from(w)[0] ?? "";
  if (words.length >= 2) return (first(words[0]) + first(words[words.length - 1])).toUpperCase();
  return Array.from(words[0]).slice(0, 2).join("").toUpperCase();
}
