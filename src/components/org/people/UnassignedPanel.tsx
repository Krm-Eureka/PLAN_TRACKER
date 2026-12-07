"use client";

import { UserX } from "lucide-react";
import { ORG_RANK_LABEL } from "@/constants/org";
import type { RankedPerson } from "@/utils/orgPeople";

/** โหมดแก้: คนในแผนกที่ยังไม่มีหัวหน้า (ยกเว้น Manager) — คลิกเพื่อเปิดแผงแก้ไข */
export function UnassignedPanel({ people, onSelect }: { people: RankedPerson[]; onSelect: (id: string) => void }) {
  if (!people.length) return null;
  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm" data-testid="org-unassigned">
      <p className="mb-2 flex items-center gap-1.5 font-medium text-amber-800">
        <UserX className="h-4 w-4" /> No supervisor yet ({people.length})
      </p>
      <div className="flex flex-wrap gap-1.5">
        {people.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => onSelect(p.id)}
            className="rounded-full border border-amber-300 bg-white px-2.5 py-0.5 text-xs text-slate-700 hover:bg-amber-100"
          >
            {p.name} <span className="text-slate-400">· {ORG_RANK_LABEL[p.org_rank]}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
