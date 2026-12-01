import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { safeErrorMessage } from "@/lib/apiError";
import { requireUserAdmin } from "@/lib/adminGuard";
import { pageMeta, parsePaging } from "@/lib/paging";

const CSV_MAX_ROWS = 5000;

/** Bangkok day "YYYY-MM-DD" → UTC instant at its start (or end) */
function bangkokDay(day: string, end = false): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const d = new Date(`${day}T${end ? "23:59:59.999" : "00:00:00.000"}+07:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * System activity log for admins.
 * GET /api/admin/activity?from=YYYY-MM-DD&to=YYYY-MM-DD&actor=<userId>&action=&entity=&source=&q=&page=&limit=
 * &format=csv → CSV download (max 5000 rows, newest first)
 */
export async function GET(req: NextRequest) {
  try {
    const auth = await requireUserAdmin();
    if ("error" in auth) return auth.error;

    const sp = new URL(req.url).searchParams;
    const from = bangkokDay(sp.get("from") || "");
    const to = bangkokDay(sp.get("to") || "", true);
    const actor = (sp.get("actor") || "").trim();
    const action = (sp.get("action") || "").trim();
    const entity = (sp.get("entity") || "").trim();
    const source = (sp.get("source") || "").trim();
    const q = (sp.get("q") || "").trim();
    const like = (v: string) => ({ contains: v, mode: "insensitive" as const });

    const where = {
      AND: [
        from || to ? { created_at: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {},
        actor ? { actor_id: actor } : {},
        action ? { action } : {},
        entity ? { entity_type: entity } : {},
        source ? { source } : {},
        q ? { OR: [{ action: like(q) }, { project_name: like(q) }, { user_name: like(q) }, { user_email: like(q) }] } : {},
      ],
    };

    if (sp.get("format") === "csv") {
      const rows = await prisma.log.findMany({ where, orderBy: { created_at: "desc" }, take: CSV_MAX_ROWS });
      const header = ["time_utc", "action", "subject", "user_name", "user_email", "entity_type", "entity_id", "project_id", "source", "details"];
      const lines = [
        header.join(","),
        ...rows.map((r) =>
          [r.created_at.toISOString(), r.action, r.project_name, r.user_name, r.user_email, r.entity_type, r.entity_id, r.project_id, r.source, r.details]
            .map(csvCell)
            .join(",")
        ),
      ];
      return new NextResponse("﻿" + lines.join("\n"), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="activity-log-${new Date().toISOString().slice(0, 10)}.csv"`,
        },
      });
    }

    const paging = parsePaging(sp, { defaultLimit: 50, maxLimit: 200 });
    const [total, rows, actions, actors] = await Promise.all([
      prisma.log.count({ where }),
      prisma.log.findMany({ where, orderBy: [{ created_at: "desc" }, { id: "desc" }], skip: paging.skip, take: paging.limit }),
      prisma.log.groupBy({ by: ["action"], _count: { _all: true }, orderBy: { action: "asc" } }),
      prisma.user.findMany({ select: { id: true, name_en: true, name_th: true, email: true }, orderBy: { name_en: "asc" } }),
    ]);

    return NextResponse.json({
      status: "success",
      data: rows.map((r) => ({ ...r, created_at: r.created_at.toISOString() })),
      meta: pageMeta(total, paging),
      filters: {
        actions: actions.filter((a) => a.action).map((a) => ({ action: a.action as string, count: a._count._all })),
        actors: actors.map((u) => ({ id: u.id, name: u.name_en || u.name_th || u.email })),
      },
    });
  } catch (error: unknown) {
    console.error("GET /api/admin/activity error:", error);
    return NextResponse.json({ status: "error", message: safeErrorMessage(error, "Failed to load activity log") }, { status: 500 });
  }
}
