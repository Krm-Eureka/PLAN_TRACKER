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
