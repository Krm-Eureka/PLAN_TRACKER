"use client";

import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { LOG_ENTITIES, LOG_SOURCES } from "@/constants/audit";
import type { ActivityFilterOptions, ActivityFilters as Filters } from "./types";

const inputCls = "h-9 rounded-md border border-slate-200 bg-white px-2 text-sm";
const SOURCE_LABEL: Record<(typeof LOG_SOURCES)[number], string> = { WEB: "Web", LINE: "LINE", SYSTEM: "System" };

/** ตัวกรองของ Activity log — แก้ในฟอร์มก่อน กด Apply จึงค่อยใช้ (ค่าที่ใช้อยู่เก็บใน URL) */
export function ActivityFilters({
  value,
  options,
  onApply,
}: {
  value: Filters;
  options: ActivityFilterOptions;
  onApply: (next: Filters) => void;
}) {
  const [draft, setDraft] = useState<Filters>(value);
  useEffect(() => setDraft(value), [value]);

  const set = (k: keyof Filters) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setDraft((f) => ({ ...f, [k]: e.target.value }));
  const empty: Filters = { from: "", to: "", actor: "", action: "", entity: "", source: "", q: "" };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onApply(draft);
      }}
      className="flex flex-wrap items-end gap-2"
    >
      <label className="text-xs text-slate-500">
        From
        <input type="date" value={draft.from} onChange={set("from")} className={`${inputCls} block`} />
      </label>
      <label className="text-xs text-slate-500">
        To
        <input type="date" value={draft.to} onChange={set("to")} className={`${inputCls} block`} />
      </label>
      <select aria-label="Person" value={draft.actor} onChange={set("actor")} className={inputCls}>
        <option value="">Everyone</option>
        {options.actors.map((a) => (
          <option key={a.id} value={a.id}>{a.name}</option>
        ))}
      </select>
      <select aria-label="Action" value={draft.action} onChange={set("action")} className={inputCls}>
        <option value="">All actions</option>
        {options.actions.map((a) => (
          <option key={a.action} value={a.action}>{a.action} ({a.count})</option>
        ))}
      </select>
      <select aria-label="Type" value={draft.entity} onChange={set("entity")} className={inputCls}>
        <option value="">All types</option>
        {LOG_ENTITIES.map((t) => (
          <option key={t} value={t}>{t}</option>
        ))}
      </select>
      <select aria-label="Source" value={draft.source} onChange={set("source")} className={inputCls}>
        <option value="">All sources</option>
        {LOG_SOURCES.map((s) => (
          <option key={s} value={s}>{SOURCE_LABEL[s]}</option>
        ))}
      </select>
      <div className="relative min-w-[180px] flex-1">
        <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
        <input value={draft.q} onChange={set("q")} placeholder="Search action, subject, person" className={`${inputCls} w-full pl-7`} />
      </div>
      <button type="submit" className="h-9 rounded-md bg-emerald-600 px-3 text-sm font-medium text-white hover:bg-emerald-700">
        Apply
      </button>
      <button
        type="button"
        onClick={() => {
          setDraft(empty);
          onApply(empty);
        }}
        className="h-9 px-2 text-sm text-slate-500 hover:underline"
      >
        Reset
      </button>
    </form>
  );
}
