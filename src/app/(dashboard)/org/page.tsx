import { redirect } from "next/navigation";
import { Network } from "lucide-react";
import { getSessionContext, isActiveContext } from "@/lib/permissions";
import { getOrgView } from "@/lib/orgService";
import { OrgChart } from "@/components/org/OrgChart";

export const dynamic = "force-dynamic";

/** ผังองค์กร — ทุกคนที่บัญชีใช้งานได้ดูได้; แก้ได้เฉพาะแอดมิน / ผู้จัดการผู้ใช้ทั้งองค์กร */
export default async function OrgPage() {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/auth/signin");
  if (!isActiveContext(ctx)) redirect("/");

  const view = await getOrgView(ctx);
  return (
    <div className="space-y-4">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-slate-900">
          <Network className="h-6 w-6 text-emerald-600" /> Org Chart
        </h1>
        <p className="text-sm text-slate-500">Company, divisions, departments and teams. Heads are shown for reference and do not change permissions.</p>
      </div>
      <OrgChart initial={JSON.parse(JSON.stringify(view))} />
    </div>
  );
}
