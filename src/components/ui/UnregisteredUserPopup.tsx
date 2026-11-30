"use client";

import React, { useEffect, useState } from "react";
import axios from "axios";
import { Clock, Loader2, Mail, ShieldAlert } from "lucide-react";
import { signOut } from "next-auth/react";

type Status = {
  registered: boolean;
  pending: boolean;
  suggestedName: string;
  departments: { id: string; name: string }[];
};

const ADMIN_EMAIL = "witsarut@eurekaautomation.co.th";

const inputCls =
  "w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20";

/**
 * Shown to signed-in people who have no account yet (request form)
 * or whose request is waiting for an admin (pending notice).
 */
export function UnregisteredUserPopup({ forcePending = false }: { forcePending?: boolean }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [loadError, setLoadError] = useState("");
  const [form, setForm] = useState({ emp_id: "", name_en: "", name_th: "", nickname: "", position: "", department_id: "" });
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);

  useEffect(() => {
    let alive = true;
    axios
      .get("/api/me/register")
      .then((res) => {
        if (!alive) return;
        const d = res.data.data as Status;
        setStatus(d);
        setForm((f) => ({ ...f, name_en: f.name_en || d.suggestedName || "" }));
      })
      .catch(() => alive && setLoadError("Could not load the form. Please refresh the page."));
    return () => {
      alive = false;
    };
  }, []);

  const pending = forcePending || sent || (status?.registered ?? false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSending(true);
    setError("");
    try {
      await axios.post("/api/me/register", form);
      setSent(true);
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setError(msg || "Could not send the request");
    } finally {
      setSending(false);
    }
  };

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className={`flex items-center gap-3 p-5 text-white ${pending ? "bg-amber-500" : "bg-emerald-600"}`}>
          {pending ? <Clock size={28} /> : <ShieldAlert size={28} />}
          <h2 className="text-xl font-bold">{pending ? "Waiting for approval" : "Request access"}</h2>
        </div>

        <div className="p-6">
          {pending ? (
            <div className="space-y-3 text-sm text-slate-600">
              <p>Your request has been sent. An administrator will assign your role.</p>
              <p>After approval, sign in again (or wait a few minutes) to start using the system.</p>
            </div>
          ) : loadError ? (
            <p className="text-sm text-rose-600">{loadError}</p>
          ) : !status ? (
            <div className="flex items-center gap-2 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading…
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-3">
              <p className="text-sm text-slate-600">
                You signed in, but you don&apos;t have an account yet. Fill in your details and an administrator will approve it.
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="text-sm">
                  <span className="mb-1 block font-medium text-slate-700">Employee ID *</span>
                  <input required className={inputCls} value={form.emp_id} onChange={set("emp_id")} />
                </label>
                <label className="text-sm">
                  <span className="mb-1 block font-medium text-slate-700">Department *</span>
                  <select required className={inputCls} value={form.department_id} onChange={set("department_id")}>
                    <option value="">— Choose —</option>
                    {status.departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-sm">
                  <span className="mb-1 block font-medium text-slate-700">Name (English) *</span>
                  <input required className={inputCls} placeholder="First Last" value={form.name_en} onChange={set("name_en")} />
                </label>
                <label className="text-sm">
                  <span className="mb-1 block font-medium text-slate-700">Name (Thai)</span>
                  <input className={inputCls} value={form.name_th} onChange={set("name_th")} />
                </label>
                <label className="text-sm">
                  <span className="mb-1 block font-medium text-slate-700">Nickname</span>
                  <input className={inputCls} value={form.nickname} onChange={set("nickname")} />
                </label>
                <label className="text-sm">
                  <span className="mb-1 block font-medium text-slate-700">Position</span>
                  <input className={inputCls} value={form.position} onChange={set("position")} />
                </label>
              </div>
              {error && <p className="text-sm text-rose-600">{error}</p>}
              <button
                type="submit"
                disabled={sending}
                className="w-full rounded-lg bg-emerald-600 py-2.5 font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
              >
                {sending ? "Sending…" : "Send request"}
              </button>
            </form>
          )}

          <div className="mt-4 flex items-start gap-2 rounded-lg border border-blue-100 bg-blue-50 p-3 text-sm text-blue-900">
            <Mail className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
            <p>
              No account or need help? Contact the system administrator:{" "}
              <a href={`mailto:${ADMIN_EMAIL}`} className="font-medium underline">
                {ADMIN_EMAIL}
              </a>
            </p>
          </div>

          <button
            type="button"
            onClick={() => signOut({ callbackUrl: "/auth/signin" })}
            className="mt-4 w-full rounded-lg border border-slate-200 py-2 text-sm text-slate-600 hover:bg-slate-50"
          >
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
}
