"use client";

import { ShieldAlert } from "lucide-react";
import { signOut } from "next-auth/react";
import { ADMIN_CONTACT_EMAIL } from "@/constants/admin";

const ADMIN_EMAIL = ADMIN_CONTACT_EMAIL;

/** Shown to signed-in people who have no account (or no role yet) in the system. */
export function UnregisteredUserPopup() {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex flex-col items-center gap-3 bg-red-500 p-6 text-white">
          <div className="rounded-full bg-white/20 p-4">
            <ShieldAlert size={40} />
          </div>
          <h2 className="text-center text-2xl font-bold">No access yet</h2>
        </div>
        <div className="space-y-5 p-6 text-center">
          <p className="text-slate-600">
            You signed in successfully, but your account has not been set up in the system yet.
          </p>
          <div className="rounded-xl border border-blue-100 bg-blue-50 p-4 text-sm text-blue-900">
            Please contact the system administrator:
            <div className="mt-1 select-all font-semibold">{ADMIN_EMAIL}</div>
          </div>
          <button
            type="button"
            onClick={() => signOut({ callbackUrl: "/auth/signin" })}
            className="w-full rounded-lg bg-red-600 py-3 font-semibold text-white hover:bg-red-700"
          >
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
}
