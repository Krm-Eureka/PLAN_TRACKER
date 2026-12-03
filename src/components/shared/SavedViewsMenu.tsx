"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Bookmark, ChevronDown, Globe2, Lock, Pencil, Star, Trash2, X } from "lucide-react";
import { useSavedViews } from "@/hooks/useSavedViews";
import { apiErrorMessage } from "@/utils/apiErrorMessage";
import { useEscapeToClose } from "@/hooks/useEscapeToClose";
import { showToast } from "@/utils/toast";
import { SAVED_VIEW_NAME_MAX, type SavedViewDto, type SavedViewPage } from "@/constants/savedViews";
import { activeSavedView, canonicalViewQuery, clearedViewHref, savedViewHref } from "@/utils/savedViews";
import { RequiredMark } from "@/components/ui/RequiredMark";

/**
 * เมนู Views ▾ — บันทึก/เปิด/แชร์ตัวกรองของหน้าที่ใช้อยู่ (ตัวกรองต้องอยู่ใน URL)
 * applyDefault = true → เมื่อโหลดรายการเสร็จและมี view เริ่มต้น จะเปิด view นั้นแทนหน้าเปล่า (ทำครั้งเดียว)
 *   "when-empty" = ทำเฉพาะเมื่อเปิดหน้ามาโดย URL ไม่มี query เลย
 *   (หน้า Projects ทำฝั่ง server แล้ว จึงไม่ต้องส่ง)
 */
export function SavedViewsMenu({ page, applyDefault = false }: { page: SavedViewPage; applyDefault?: boolean | "when-empty" }) {
  const router = useRouter();
  const sp = useSearchParams();
  const [openedEmpty] = useState(() => sp.toString() === "");
  const shouldApplyDefault = applyDefault === "when-empty" ? openedEmpty : applyDefault;
  const sv = useSavedViews(page);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const appliedRef = useRef(false);

  const currentQuery = canonicalViewQuery(page, sp);
  const { view: active, modified } = activeSavedView(page, sv.views, sp);

  useEscapeToClose(open, () => setOpen(false));

  // คลิกนอกเมนู = ปิด
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  useEffect(() => {
    if (!shouldApplyDefault || appliedRef.current || !sv.loaded) return;
    appliedRef.current = true;
    const def = sv.views.find((v) => v.id === sv.defaultId);
    if (def) router.replace(savedViewHref(page, def), { scroll: false });
  }, [shouldApplyDefault, sv.loaded, sv.views, sv.defaultId, page, router]);

  const go = (v: SavedViewDto) => {
    setOpen(false);
    router.push(savedViewHref(page, v), { scroll: false });
  };

  /** ทำคำสั่ง + แจ้งผล; คืนค่าผลลัพธ์ หรือ null ถ้าไม่สำเร็จ */
  const run = async <T,>(fn: () => Promise<T>, okMessage: string | null, failMessage: string): Promise<T | null> => {
    setBusy(true);
    try {
      const out = await fn();
      if (okMessage) showToast.success(okMessage);
      return out;
    } catch (e) {
      showToast.error(apiErrorMessage(e, failMessage));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const mine = sv.views.filter((v) => v.is_mine);
  const shared = sv.views.filter((v) => !v.is_mine);

  return (
    <div ref={rootRef} className="relative" data-testid="saved-views">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="inline-flex h-8 max-w-[16rem] items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 text-sm text-slate-700 hover:bg-slate-50"
      >
        <Bookmark className="h-4 w-4 shrink-0 text-slate-400" />
        <span className="truncate">{active ? active.name : "Views"}</span>
        {modified && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" title="Filters changed since this view was saved" />}
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
      </button>

      {open && (
        <div role="menu" className="absolute right-0 z-40 mt-1 w-80 rounded-lg border border-slate-200 bg-white p-1 text-sm shadow-lg">
          {sv.error && <p className="px-2 py-1.5 text-xs text-rose-600">{sv.error}</p>}
          {!sv.loaded && !sv.error && <p className="px-2 py-1.5 text-xs text-slate-400">Loading…</p>}

          {sv.loaded && (
            <>
              <Section title="My views" empty="No saved views yet">
                {mine.map((v) => (
                  <ViewRow key={v.id} view={v} {...rowProps(v)} />
                ))}
              </Section>
              {shared.length > 0 && (
                <Section title="Shared with everyone">
                  {shared.map((v) => (
                    <ViewRow key={v.id} view={v} {...rowProps(v)} />
                  ))}
                </Section>
              )}

              <div className="mt-1 border-t border-slate-100 pt-1">
                {active && modified && active.can_edit && (
                  <MenuButton
                    disabled={busy}
                    onClick={() =>
                      void run(() => sv.update(active.id, { query: currentQuery }), `Updated “${active.name}”`, "Could not update the view")
                    }
                  >
                    Update “{active.name}” with current filters
                  </MenuButton>
                )}
                {saving ? (
                  <SaveForm
                    canShare={sv.canShare}
                    busy={busy}
                    onCancel={() => setSaving(false)}
                    onSave={async (name, shareOrg, makeDefault) => {
                      const created = await run(
                        () => sv.create({ name, query: currentQuery, visibility: shareOrg ? "ORG" : "PRIVATE", make_default: makeDefault }),
                        `Saved “${name}”`,
                        "Could not save the view"
                      );
                      if (created) {
                        setSaving(false);
                        go(created);
                      }
                    }}
                  />
                ) : (
                  <MenuButton onClick={() => setSaving(true)}>Save current view…</MenuButton>
                )}
                <MenuButton
                  onClick={() => {
                    setOpen(false);
                    router.push(clearedViewHref(page), { scroll: false });
                  }}
                >
                  Clear filters
                </MenuButton>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );

  function rowProps(v: SavedViewDto) {
    return {
      active: active?.id === v.id,
      isDefault: sv.defaultId === v.id,
      canShare: sv.canShare,
      busy,
      onOpen: () => go(v),
      onToggleDefault: () =>
        void run(
          () => sv.setDefault(sv.defaultId === v.id ? null : v.id),
          sv.defaultId === v.id ? "Default view removed" : `“${v.name}” opens by default`,
          "Could not change the default view"
        ),
      onRename: async (name: string) => (await run(() => sv.update(v.id, { name }), null, "Could not rename the view")) !== null,
      onToggleShare: () =>
        void run(
          () => sv.update(v.id, { visibility: v.visibility === "ORG" ? "PRIVATE" : "ORG" }),
          v.visibility === "ORG" ? `“${v.name}” is now private` : `“${v.name}” is shared with everyone`,
          "Could not change sharing"
        ),
      onDelete: () => void run(() => sv.remove(v.id), `Deleted “${v.name}”`, "Could not delete the view"),
    };
  }
}

function Section({ title, empty, children }: { title: string; empty?: string; children: React.ReactNode[] }) {
  return (
    <div className="py-1">
      <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">{title}</p>
      {children.length ? children : empty ? <p className="px-2 py-1 text-xs text-slate-400">{empty}</p> : null}
    </div>
  );
}

function MenuButton({ children, onClick, disabled }: { children: React.ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      className="block w-full truncate rounded-md px-2 py-1.5 text-left text-slate-700 hover:bg-slate-50 disabled:opacity-50"
    >
      {children}
    </button>
  );
}

function ViewRow(props: {
  view: SavedViewDto;
  active: boolean;
  isDefault: boolean;
  canShare: boolean;
  busy: boolean;
  onOpen: () => void;
  onToggleDefault: () => void;
  onRename: (name: string) => Promise<boolean>;
  onToggleShare: () => void;
  onDelete: () => void;
}) {
  const { view: v } = props;
  const [renaming, setRenaming] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [name, setName] = useState(v.name);
  const iconBtn = "rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50";

  if (renaming) {
    return (
      <form
        className="flex items-center gap-1 px-1 py-0.5"
        onSubmit={async (e) => {
          e.preventDefault();
          if (name.trim() && (await props.onRename(name.trim()))) setRenaming(false);
        }}
      >
        <input
          autoFocus
          value={name}
          maxLength={SAVED_VIEW_NAME_MAX}
          onChange={(e) => setName(e.target.value)}
          aria-label="View name"
          className="h-7 flex-1 rounded border border-slate-200 px-2 text-sm focus:border-emerald-500 focus:outline-none"
        />
        <button type="submit" disabled={props.busy || !name.trim()} className="rounded bg-emerald-600 px-2 py-1 text-xs text-white disabled:opacity-50">
          Save
        </button>
        <button type="button" onClick={() => setRenaming(false)} className={iconBtn} aria-label="Cancel">
          <X className="h-3.5 w-3.5" />
        </button>
      </form>
    );
  }

  return (
    <div className={`group flex items-center gap-1 rounded-md px-1 ${props.active ? "bg-emerald-50" : "hover:bg-slate-50"}`}>
      <button
        type="button"
        onClick={props.onToggleDefault}
        disabled={props.busy}
        className={iconBtn}
        title={props.isDefault ? "Opens by default — click to remove" : "Open this view by default"}
        aria-label={props.isDefault ? `Remove ${v.name} as default` : `Make ${v.name} the default`}
        aria-pressed={props.isDefault}
      >
        <Star className={`h-3.5 w-3.5 ${props.isDefault ? "fill-amber-400 text-amber-500" : ""}`} />
      </button>
      <button type="button" role="menuitem" onClick={props.onOpen} className="min-w-0 flex-1 py-1.5 text-left">
        <span className={`block truncate ${props.active ? "font-medium text-emerald-800" : "text-slate-700"}`}>{v.name}</span>
        {!v.is_mine && <span className="block truncate text-[11px] text-slate-400">by {v.owner_name || "someone"}</span>}
      </button>
      {v.is_mine && v.visibility === "ORG" && <Globe2 className="h-3.5 w-3.5 shrink-0 text-sky-500" aria-label="Shared" />}
      {v.can_edit &&
        (confirmDelete ? (
          <span className="flex items-center gap-1">
            <button type="button" onClick={props.onDelete} disabled={props.busy} className="rounded bg-rose-600 px-1.5 py-0.5 text-[11px] text-white">
              Delete
            </button>
            <button type="button" onClick={() => setConfirmDelete(false)} className={iconBtn} aria-label="Keep view">
              <X className="h-3.5 w-3.5" />
            </button>
          </span>
        ) : (
          <span className="flex items-center opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
            <button type="button" onClick={() => setRenaming(true)} className={iconBtn} title="Rename" aria-label={`Rename ${v.name}`}>
              <Pencil className="h-3.5 w-3.5" />
            </button>
            {(props.canShare || v.visibility === "ORG") && (
              <button
                type="button"
                onClick={props.onToggleShare}
                disabled={props.busy}
                className={iconBtn}
                title={v.visibility === "ORG" ? "Make private" : "Share with everyone"}
                aria-label={v.visibility === "ORG" ? `Make ${v.name} private` : `Share ${v.name} with everyone`}
              >
                {v.visibility === "ORG" ? <Lock className="h-3.5 w-3.5" /> : <Globe2 className="h-3.5 w-3.5" />}
              </button>
            )}
            <button type="button" onClick={() => setConfirmDelete(true)} className={iconBtn} title="Delete" aria-label={`Delete ${v.name}`}>
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </span>
        ))}
    </div>
  );
}

function SaveForm(props: {
  canShare: boolean;
  busy: boolean;
  onCancel: () => void;
  onSave: (name: string, shareOrg: boolean, makeDefault: boolean) => void;
}) {
  const [name, setName] = useState("");
  const [shareOrg, setShareOrg] = useState(false);
  const [makeDefault, setMakeDefault] = useState(false);
  return (
    <form
      className="space-y-2 p-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) props.onSave(name.trim(), shareOrg, makeDefault);
      }}
    >
      <label className="block space-y-1 text-xs text-slate-600">
        <span>
          View name <RequiredMark />
        </span>
        <input
          autoFocus
          value={name}
          maxLength={SAVED_VIEW_NAME_MAX}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. My open tasks"
          aria-label="View name"
          className="h-8 w-full rounded-md border border-slate-200 px-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
        />
      </label>
      {props.canShare && (
        <label className="flex items-center gap-2 text-xs text-slate-600">
          <input type="checkbox" checked={shareOrg} onChange={(e) => setShareOrg(e.target.checked)} />
          Share with everyone
        </label>
      )}
      <label className="flex items-center gap-2 text-xs text-slate-600">
        <input type="checkbox" checked={makeDefault} onChange={(e) => setMakeDefault(e.target.checked)} />
        Open this view by default
      </label>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={props.onCancel} className="rounded-md px-2 py-1 text-xs text-slate-600 hover:bg-slate-50">
          Cancel
        </button>
        <button type="submit" disabled={props.busy || !name.trim()} className="rounded-md bg-emerald-600 px-3 py-1 text-xs font-medium text-white disabled:opacity-50">
          Save view
        </button>
      </div>
    </form>
  );
}
