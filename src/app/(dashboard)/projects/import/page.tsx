import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, FileSpreadsheet } from "lucide-react";
import { getSessionContext, getRolePermissions } from "@/lib/permissions";
import { ProjectImport } from "@/components/projects/ProjectImport";

export const dynamic = "force-dynamic";

export default async function ProjectImportPage() {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/auth/signin");
  const perms = await getRolePermissions(ctx);
  if (perms.projectEditScope !== "GLOBAL") redirect("/projects");

  return (
    <div className="space-y-5 animate-in fade-in slide-in-from-bottom-4 duration-700">
      <div>
        <Link href="/projects" className="mb-2 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-900">
          <ArrowLeft className="h-4 w-4" /> Back to Projects
        </Link>
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-slate-900">
          <FileSpreadsheet className="h-7 w-7 text-emerald-600" /> Import projects from sheet
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Every row is checked before import. Codes must be unique; existing projects are skipped, never overwritten.
        </p>
      </div>
      <ProjectImport />
    </div>
  );
}
