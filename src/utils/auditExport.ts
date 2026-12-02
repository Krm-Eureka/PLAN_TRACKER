import { readAuditDetails } from "@/utils/auditDiff";
import { bangkokDateTime } from "@/utils/date";
import { spreadsheetText } from "@/utils/csvSafe";

/**
 * คอลัมน์ของไฟล์ export Audit Trail (CSV / Excel) — pure
 * ทุกเซลล์ผ่าน spreadsheetText กันสูตร (Formula Injection)
 */
export const AUDIT_EXPORT_HEADERS = [
  "time_bangkok",
  "time_utc",
  "action",
  "subject",
  "user_name",
  "user_email",
  "source",
  "entity_type",
  "entity_id",
  "project_id",
  "changed_fields",
  "reason",
  "details",
] as const;

export type AuditExportInput = {
  created_at: string;
  action: string | null;
  project_name: string | null;
  user_name: string | null;
  user_email: string | null;
  source: string | null;
  entity_type: string | null;
  entity_id: string | null;
  project_id: string | null;
  details: unknown;
};

export function auditExportRow(r: AuditExportInput): string[] {
  const d = readAuditDetails(r.details);
  return [
    bangkokDateTime(r.created_at),
    r.created_at,
    r.action,
    r.project_name,
    r.user_name,
    r.user_email,
    r.source,
    r.entity_type,
    r.entity_id,
    r.project_id,
    d.changes.map((c) => c.field).join(", "),
    d.reason ?? "",
    r.details == null ? "" : JSON.stringify(r.details),
  ].map(spreadsheetText);
}
