"use client";

import { usePathname, useRouter } from "next/navigation";
import { startNavProgress } from "@/components/layout/NavigationProgress";

/** Department picker for the Reports page (organization-wide viewers only) */
export function ReportDeptSelect({
  value,
  options,
}: {
  value: string;
  options: { code: string; name: string; count: number }[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  return (
    <select
      aria-label="Department"
      value={value}
      onChange={(e) => {
        startNavProgress();
        router.push(`${pathname}?dept=${encodeURIComponent(e.target.value)}`);
      }}
      className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 shadow-sm"
    >
      <option value="all">All departments</option>
      {options.map((o) => (
        <option key={o.code} value={o.code}>
          {o.name} ({o.count})
        </option>
      ))}
    </select>
  );
}
