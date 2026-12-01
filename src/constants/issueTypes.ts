/** Issue Type สำหรับ Issue Log */
export const ISSUE_TYPES = [
  { key: "mechanical", label: "Mechanical" },
  { key: "electrical", label: "Electrical" },
  { key: "program", label: "Program" },
  { key: "part", label: "Part / Material" },
  { key: "customer", label: "Customer" },
  { key: "other", label: "Other" },
] as const;

export type IssueTypeKey = (typeof ISSUE_TYPES)[number]["key"];

const KEYS = new Set<string>(ISSUE_TYPES.map((t) => t.key));

export function normalizeIssueType(v: unknown): IssueTypeKey | null {
  const s = String(v ?? "").trim().toLowerCase();
  return KEYS.has(s) ? (s as IssueTypeKey) : null;
}

export function issueTypeLabel(v: unknown): string {
  return ISSUE_TYPES.find((t) => t.key === v)?.label ?? "";
}
