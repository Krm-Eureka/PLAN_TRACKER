"use client";

import { useState } from "react";
import { X } from "lucide-react";
import {
  CORE_PHASE_CODES,
  PHASE_TAG_GROUPS,
  PHASE_TAGS,
  MAX_TAGS_PER_TASK,
  describePhaseTag,
  parsePhaseTag,
  type PhaseTagGroup,
} from "@/constants/phaseTags";

/** ป้าย tag เล็ก ๆ — สีตามกลุ่ม, ชี้เมาส์เห็นชื่อเต็มและความหมาย */
export function PhaseTagChip({ tag, size = "sm" }: { tag: string; size?: "xs" | "sm" }) {
  const d = describePhaseTag(tag);
  if (!d) return null;
  const g = PHASE_TAG_GROUPS[d.group];
  return (
    <span
      title={`${d.title}\n${d.detail}\nGroup: ${g.label}`}
      className={`inline-flex shrink-0 items-center rounded border font-mono font-semibold leading-none ${g.chip} ${
        size === "xs" ? "px-1 py-0.5 text-[9px]" : "px-1.5 py-0.5 text-[10px]"
      }`}
    >
      {tag}
    </span>
  );
}

/** แสดงหลาย tag ต่อกัน (ไม่แสดงอะไรถ้าไม่มี) */
export function PhaseTagList({ tags, size = "sm", max = 4 }: { tags: string[]; size?: "xs" | "sm"; max?: number }) {
  if (!tags.length) return null;
  const shown = tags.slice(0, max);
  const rest = tags.length - shown.length;
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5">
      {shown.map((t) => (
        <PhaseTagChip key={t} tag={t} size={size} />
      ))}
      {rest > 0 && (
        <span className="text-[10px] text-slate-400" title={tags.slice(max).join(", ")}>
          +{rest}
        </span>
      )}
    </span>
  );
}

const GROUP_ORDER = Object.keys(PHASE_TAG_GROUPS) as PhaseTagGroup[];

/**
 * เลือก tag ขั้นงานให้ task — คลิกรหัสเพื่อเพิ่ม/เอาออก
 * ใส่รอบหรือ % ได้โดยพิมพ์ เช่น MP2, V30
 */
export function PhaseTagPicker({ value, onChange }: { value: string[]; onChange: (tags: string[]) => void }) {
  const [showAll, setShowAll] = useState(false);
  const [typed, setTyped] = useState("");
  const [err, setErr] = useState("");
  const full = value.length >= MAX_TAGS_PER_TASK;

  const add = (tag: string) => {
    if (value.includes(tag) || full) return;
    onChange([...value, tag]);
  };
  const remove = (tag: string) => onChange(value.filter((t) => t !== tag));
  const toggleBase = (code: string) => (value.includes(code) ? remove(code) : add(code));
  const addTyped = () => {
    const parts = typed.split(/[,\s]+/).filter(Boolean);
    const bad: string[] = [];
    let next = [...value];
    for (const p of parts) {
      const parsed = parsePhaseTag(p);
      if (!parsed) bad.push(p);
      else if (!next.includes(parsed.tag) && next.length < MAX_TAGS_PER_TASK) next = [...next, parsed.tag];
    }
    onChange(next);
    setErr(bad.length ? `Unknown: ${bad.join(", ")}` : "");
    setTyped("");
  };

  const codes = showAll ? PHASE_TAGS.map((t) => t.code as string) : (CORE_PHASE_CODES as readonly string[]);
  const byGroup = GROUP_ORDER.map((g) => ({
    g,
    items: PHASE_TAGS.filter((t) => t.group === g && codes.includes(t.code)),
  })).filter((x) => x.items.length);

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-1.5">
        <span className="text-xs text-slate-600">Phase tags:</span>
        {value.length === 0 && <span className="text-xs text-slate-400">None</span>}
        {value.map((t) => (
          <span key={t} className="inline-flex items-center gap-0.5">
            <PhaseTagChip tag={t} />
            <button
              type="button"
              aria-label={`Remove ${t}`}
              onClick={() => remove(t)}
              className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
      </div>

      <div className="space-y-1.5">
        {byGroup.map(({ g, items }) => {
          const gm = PHASE_TAG_GROUPS[g];
          return (
            <div key={g} className="flex flex-wrap items-center gap-1">
              <span className="inline-flex w-28 shrink-0 items-center gap-1 text-[11px] text-slate-500">
                <span className={`h-2 w-2 rounded-full ${gm.dot}`} />
                {gm.label}
              </span>
              {items.map((t) => {
                const on = value.includes(t.code);
                return (
                  <button
                    key={t.code}
                    type="button"
                    aria-pressed={on}
                    disabled={!on && full}
                    title={`${t.code} · ${t.label}\n${t.meaning}`}
                    onClick={() => toggleBase(t.code)}
                    className={`min-w-9 rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold transition disabled:opacity-40 ${
                      on ? gm.chip : "border-dashed border-slate-300 bg-white text-slate-500 hover:border-slate-400"
                    }`}
                  >
                    {t.code}
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              addTyped();
            }
          }}
          placeholder="Type a code with round, e.g. MP2, V30"
          className="w-48 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs"
          aria-label="Type a tag"
        />
        <button type="button" onClick={addTyped} disabled={!typed.trim()} className="text-xs text-emerald-700 hover:underline disabled:opacity-40">
          Add
        </button>
        <button type="button" onClick={() => setShowAll((s) => !s)} className="ml-auto text-xs text-slate-500 hover:underline">
          {showAll ? "Main phases only" : `Show all (${PHASE_TAGS.length} codes)`}
        </button>
        {err && <span className="w-full text-[11px] text-rose-600">{err}</span>}
      </div>
    </div>
  );
}
