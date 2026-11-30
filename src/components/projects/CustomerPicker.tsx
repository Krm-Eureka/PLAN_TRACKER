"use client";

import { useEffect, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { api as axios } from "@/lib/axios";
import { showToast } from "@/utils/toast";

export type CustomerOption = {
  id: string;
  display_name: string;
  name_en?: string | null;
  name_th?: string | null;
  short_name_en?: string | null;
  short_name_th?: string | null;
};

type Props = {
  customerId: string;
  /** ชื่อที่แสดงตอนเปิดฟอร์ม (client_name เดิม) */
  initialLabel?: string;
  onChange: (customer: { id: string; display_name: string } | null) => void;
};

const inputCls =
  "w-full px-3 py-2 border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-colors text-sm";

/** เลือกลูกค้าจากรายชื่อ (พิมพ์ค้นหา) หรือเพิ่มลูกค้าใหม่ในที่เดียว */
export function CustomerPicker({ customerId, initialLabel = "", onChange }: Props) {
  const [query, setQuery] = useState(initialLabel);
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<CustomerOption[]>([]);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name_en: "", name_th: "", short_name_en: "", short_name_th: "" });
  const [saving, setSaving] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const res = await axios.get("/api/customers", { params: { q: query } });
        if (!cancelled && res.data?.status === "success") setOptions(res.data.data.slice(0, 30));
      } catch {
        /* ignore */
      }
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [query, open]);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const pick = (c: { id: string; display_name: string }) => {
    setQuery(c.display_name);
    setOpen(false);
    onChange(c);
  };

  const startAdd = () => {
    const isThai = /[฀-๿]/.test(query);
    setForm({ name_en: isThai ? "" : query.trim(), name_th: isThai ? query.trim() : "", short_name_en: "", short_name_th: "" });
    setAdding(true);
    setOpen(false);
  };

  const saveNew = async () => {
    if (!form.name_en.trim() && !form.name_th.trim()) {
      showToast.error("Enter at least an English or a Thai customer name");
      return;
    }
    setSaving(true);
    try {
      const res = await axios.post("/api/customers", form);
      pick(res.data.data);
      setAdding(false);
      showToast.success("Customer added");
    } catch (err: unknown) {
      const e = err as { response?: { status?: number; data?: { message?: string; data?: { id: string; display_name: string } } } };
      if (e.response?.status === 409 && e.response.data?.data) {
        // ชื่อซ้ำ → ใช้รายการเดิม
        pick(e.response.data.data);
        setAdding(false);
        showToast.success(e.response.data.message || "Using the existing customer");
      } else {
        showToast.error(e.response?.data?.message || "Could not add the customer");
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div ref={boxRef} className="relative">
      <div className="relative">
        <input
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            if (customerId) onChange(null);
          }}
          onFocus={() => setOpen(true)}
          placeholder="Type a customer name or short name"
          className={`${inputCls} pr-8 ${customerId ? "border-emerald-300 bg-emerald-50/40" : ""}`}
        />
        {query && (
          <button
            type="button"
            aria-label="Clear customer"
            onClick={() => {
              setQuery("");
              onChange(null);
            }}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {open && (
        <div className="absolute z-50 mt-1 w-full max-h-60 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg">
          {options.map((c) => (
            <button
              type="button"
              key={c.id}
              onClick={() => pick(c)}
              className="flex w-full flex-col items-start px-3 py-2 text-left text-sm hover:bg-emerald-50"
            >
              <span className="font-medium text-slate-800">{c.display_name}</span>
              <span className="text-[11px] text-slate-500">
                {[c.name_en, c.name_th].filter((n) => n && n !== c.display_name).join(" · ")}
              </span>
            </button>
          ))}
          {query.trim() && (
            <button
              type="button"
              onClick={startAdd}
              className="flex w-full items-center gap-1.5 border-t border-slate-100 px-3 py-2 text-left text-sm font-medium text-emerald-700 hover:bg-emerald-50"
            >
              <Plus className="w-4 h-4" /> Add new customer “{query.trim()}”
            </button>
          )}
          {!query.trim() && options.length === 0 && (
            <p className="px-3 py-2 text-xs text-slate-400">No customers yet — type a name to add one</p>
          )}
        </div>
      )}

      {adding && (
        <div className="mt-2 space-y-2 rounded-lg border border-emerald-200 bg-emerald-50/40 p-3">
          <p className="text-xs font-medium text-slate-700">New customer (enter at least an English or a Thai name)</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input className={inputCls} placeholder="English name (official)" value={form.name_en} onChange={(e) => setForm({ ...form, name_en: e.target.value })} />
            <input className={inputCls} placeholder="English short name, e.g. VCDA" value={form.short_name_en} onChange={(e) => setForm({ ...form, short_name_en: e.target.value })} />
            <input className={inputCls} placeholder="Thai name (optional)" value={form.name_th} onChange={(e) => setForm({ ...form, name_th: e.target.value })} />
            <input className={inputCls} placeholder="Thai short name (optional)" value={form.short_name_th} onChange={(e) => setForm({ ...form, short_name_th: e.target.value })} />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setAdding(false)} className="rounded-md px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100">
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={saveNew}
              className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              Save customer
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
