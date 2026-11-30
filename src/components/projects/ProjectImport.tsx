"use client";

import { useEffect, useMemo, useState } from "react";
import { Upload } from "lucide-react";
import { api as axios } from "@/lib/axios";
import { showToast } from "@/utils/toast";
import { normalizeNewProjectCode } from "@/utils/projectCode";
import { classifyRows, parseSummarySheet, type ImportGroup, type SheetRow } from "@/utils/sheetImport";
import { formatDateDDMMYYYY } from "@/utils/date";

type Row = SheetRow & { editCode: string; skip: boolean };

const GROUP_META: Record<ImportGroup | "skipped", { label: string; cls: string }> = {
  ready: { label: "Ready", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  duplicate: { label: "Duplicate code", cls: "bg-amber-50 text-amber-700 border-amber-200" },
  invalid: { label: "Invalid code", cls: "bg-red-50 text-red-700 border-red-200" },
  exists: { label: "Already exists (skipped)", cls: "bg-slate-100 text-slate-600 border-slate-200" },
  skipped: { label: "Skipped", cls: "bg-slate-50 text-slate-400 border-slate-200" },
};

export function ProjectImport() {
  const [existing, setExisting] = useState<string[]>([]);
  const [departments, setDepartments] = useState<{ department_id: string; label: string }[]>([]);
  const [department, setDepartment] = useState("");
  const [timelineStart, setTimelineStart] = useState("2025-01-01");
  const [useDates, setUseDates] = useState(true);
  const [rows, setRows] = useState<Row[]>([]);
  const [fileText, setFileText] = useState("");
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<ImportGroup | "all">("all");

  useEffect(() => {
    axios
      .get("/api/projects/import")
      .then((res) => {
        setExisting(res.data.data.codes);
        setDepartments(res.data.data.departments);
      })
      .catch(() => showToast.error("Could not load data (requires organization-wide project edit rights)"));
  }, []);

  const parse = (text: string, start: string) => {
    const parsed = parseSummarySheet(text, start);
    setRows(parsed.map((r) => ({ ...r, editCode: r.code || r.rawCode, skip: false })));
    if (!parsed.length) showToast.error("No 'Project No.' header row found in the file");
  };

  const groups = useMemo(
    () => classifyRows(rows.map((r) => ({ code: normalizeNewProjectCode(r.editCode), skip: r.skip })), existing),
    [rows, existing]
  );
  const groupOf = (i: number): ImportGroup | "skipped" => (rows[i].skip ? "skipped" : groups[i]);
  const counts = rows.reduce<Record<string, number>>((m, _r, i) => {
    const g = groupOf(i);
    m[g] = (m[g] || 0) + 1;
    return m;
  }, {});
  const blocking = rows.filter((_r, i) => !rows[i].skip && (groups[i] === "duplicate" || groups[i] === "invalid")).length;
  const toImport = rows.filter((_r, i) => !rows[i].skip && groups[i] === "ready");

  const update = (i: number, patch: Partial<Row>) => setRows((prev) => prev.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const doImport = async () => {
    if (blocking) return;
    if (!confirm(`Import ${toImport.length} project(s)? Existing projects are not overwritten.`)) return;
    setBusy(true);
    try {
      const res = await axios.post("/api/projects/import", {
        apply: true,
        department,
        rows: toImport.map((r) => ({
          code: r.editCode,
          name: r.name,
          customer: r.customer,
          start: useDates ? r.start : null,
          end: useDates ? r.end : null,
        })),
      });
      showToast.success(`Imported ${res.data.data.createdProjects} project(s), ${res.data.data.createdCustomers} new customer(s)`);
      const fresh = await axios.get("/api/projects/import");
      setExisting(fresh.data.data.codes);
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } } };
      showToast.error(e.response?.data?.message || "Import failed");
    } finally {
      setBusy(false);
    }
  };

  const shown = rows.map((r, i) => ({ r, i })).filter(({ i }) => filter === "all" || groupOf(i) === filter);
  const inputCls = "h-8 rounded-md border border-slate-200 bg-white px-2 text-xs";

  return (
    <div className="space-y-4">
      <div className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 md:grid-cols-4">
        <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border-2 border-dashed border-slate-300 p-3 text-sm text-slate-600 hover:bg-slate-50 md:col-span-2">
          <Upload className="h-4 w-4" />
          Choose the CSV export of the Summary plan 2026 tab
          <input
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              const t = await f.text();
              setFileText(t);
              parse(t, timelineStart);
            }}
          />
        </label>
        <div className="text-xs">
          <span className="mb-1 block text-slate-500">Department for imported projects</span>
          <select className={`${inputCls} w-full`} value={department} onChange={(e) => setDepartment(e.target.value)}>
            <option value="">— Not set (choose later) —</option>
            {departments.map((d) => (
              <option key={d.department_id} value={d.department_id}>{d.label}</option>
            ))}
          </select>
        </div>
        <div className="space-y-1 text-xs">
          <label className="flex items-center gap-2 text-slate-600">
            <input type="checkbox" checked={useDates} onChange={(e) => setUseDates(e.target.checked)} />
            Read start/end dates from the timeline
          </label>
          <label className="block text-slate-500">
            The first timeline column is the date
            <input
              type="date"
              className={`${inputCls} ml-1`}
              value={timelineStart}
              onChange={(e) => {
                setTimelineStart(e.target.value);
                if (fileText) parse(fileText, e.target.value);
              }}
            />
          </label>
        </div>
        <p className="text-[11px] text-slate-400 md:col-span-4">
          In Google Sheets: open the Summary plan 2026 tab → File → Download → CSV (current sheet) · Only Project No. / Project Name / Customer (+ dates) are read ·
          nothing is written back to the sheet
        </p>
      </div>

      {rows.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {(["all", "ready", "duplicate", "invalid", "exists"] as const).map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setFilter(g)}
                className={`rounded-full border px-3 py-1 text-xs font-medium ${
                  filter === g ? "border-slate-800 bg-slate-800 text-white" : g === "all" ? "border-slate-200 bg-white" : GROUP_META[g].cls
                }`}
              >
                {g === "all" ? `All ${rows.length}` : `${GROUP_META[g].label} ${counts[g] || 0}`}
              </button>
            ))}
            <span className="ml-auto text-xs text-slate-500">Skipped {counts.skipped || 0}</span>
            <button
              type="button"
              disabled={busy || blocking > 0 || toImport.length === 0}
              onClick={doImport}
              title={blocking ? "Fix duplicate/invalid codes or skip those rows first" : undefined}
              className="rounded-md bg-emerald-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              Import {toImport.length} project(s)
            </button>
          </div>
          {blocking > 0 && (
            <p className="text-xs text-amber-700">
              {blocking} row(s) have duplicate or invalid codes — edit the code (e.g. change the sub-number) or click “Skip” · codes must be unique
            </p>
          )}

          <div className="overflow-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full min-w-[900px] text-sm">
              <thead className="sticky top-0 bg-slate-50 text-left text-xs text-slate-500">
                <tr>
                  <th className="px-3 py-2 font-medium">Row</th>
                  <th className="px-3 py-2 font-medium">Sheet code</th>
                  <th className="px-3 py-2 font-medium">Code to use</th>
                  <th className="px-3 py-2 font-medium">Project name</th>
                  <th className="px-3 py-2 font-medium">Customer</th>
                  <th className="px-3 py-2 font-medium">Dates</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shown.map(({ r, i }) => {
                  const g = groupOf(i);
                  return (
                    <tr key={`${r.rowNo}-${i}`} className={r.skip ? "opacity-50" : ""}>
                      <td className="px-3 py-1.5 text-xs text-slate-400">{r.rowNo}</td>
                      <td className="px-3 py-1.5 font-mono text-xs text-slate-500">{r.rawCode}</td>
                      <td className="px-3 py-1.5">
                        <input
                          aria-label={`Code for row ${r.rowNo}`}
                          className={`${inputCls} w-32 font-mono`}
                          value={r.editCode}
                          disabled={r.skip || g === "exists"}
                          onChange={(e) => update(i, { editCode: e.target.value.toUpperCase() })}
                        />
                      </td>
                      <td className="px-3 py-1.5">
                        <input aria-label={`Name for row ${r.rowNo}`} className={`${inputCls} w-full`} value={r.name} disabled={r.skip} onChange={(e) => update(i, { name: e.target.value })} />
                      </td>
                      <td className="px-3 py-1.5 text-xs text-slate-700">{r.customer || "-"}</td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-xs text-slate-500">
                        {useDates && r.start ? `${formatDateDDMMYYYY(r.start)} – ${formatDateDDMMYYYY(r.end || r.start)}` : "-"}
                      </td>
                      <td className="px-3 py-1.5">
                        <span className={`inline-block rounded-full border px-2 py-0.5 text-[11px] ${GROUP_META[g].cls}`}>{GROUP_META[g].label}</span>
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        {g !== "exists" && (
                          <button type="button" className="text-xs text-slate-500 hover:text-slate-800" onClick={() => update(i, { skip: !r.skip })}>
                            {r.skip ? "Restore" : "Skip"}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
