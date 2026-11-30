"use client";
import { shortPersonName } from "@/utils/personName";

import { useMemo, useState } from "react";
import { X } from "lucide-react";

type UserLite = {
  id?: string;
  name_en?: string;
  name_th?: string;
  nickname?: string;
  department?: string;
  department_id?: string | null;
  position?: string;
};

type Props = {
  users: UserLite[];
  value: string[]; // ลำดับ = ลำดับที่เลือก (คนแรกคือผู้รับผิดชอบหลักคนแรก)
  onChange: (ids: string[]) => void;
};

const label = (u: UserLite) => shortPersonName(u) || u.id || "";

/** เลือกผู้รับผิดชอบหลักได้หลายคน: พิมพ์ค้นหาชื่อ/ชื่อเล่น/แผนก แล้วกดเพิ่ม */
export function ManagerMultiSelect({ users, value, onChange }: Props) {
  const [query, setQuery] = useState("");
  const byId = useMemo(() => new Map(users.filter((u) => u.id).map((u) => [u.id as string, u])), [users]);

  const q = query.trim().toLowerCase();
  const matches = q
    ? users
        .filter((u) => u.id && !value.includes(u.id))
        .filter((u) =>
          [u.name_th, u.name_en, u.nickname, u.department, u.department_id, u.position]
            .map((x) => String(x || "").toLowerCase())
            .some((x) => x.includes(q))
        )
        .slice(0, 8)
    : [];

  return (
    <div>
      <div className="flex flex-wrap gap-1.5 mb-1.5">
        {value.map((id, i) => {
          const u = byId.get(id);
          return (
            <span
              key={id}
              className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800"
            >
              {i === 0 && <span className="text-[10px] text-emerald-600">Lead ·</span>}
              {u ? label(u) : id}
              <button
                type="button"
                aria-label={`Remove ${u ? label(u) : id}`}
                onClick={() => onChange(value.filter((x) => x !== id))}
                className="text-emerald-600 hover:text-emerald-900"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          );
        })}
        {value.length === 0 && <span className="text-xs text-slate-400">None selected</span>}
      </div>
      <div className="relative">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && matches[0]?.id) {
              e.preventDefault();
              onChange([...value, matches[0].id]);
              setQuery("");
            }
          }}
          placeholder="Type a name, nickname or department to add someone"
          className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
        />
        {matches.length > 0 && (
          <div className="absolute z-50 mt-1 w-full rounded-lg border border-slate-200 bg-white shadow-lg">
            {matches.map((u) => (
              <button
                type="button"
                key={u.id}
                onClick={() => {
                  onChange([...value, u.id as string]);
                  setQuery("");
                }}
                className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-emerald-50"
              >
                <span>{label(u)}</span>
                <span className="text-[11px] text-slate-400">{u.department || u.department_id || u.position}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
