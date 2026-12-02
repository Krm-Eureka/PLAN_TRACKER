import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("next-auth/next", () => ({ getServerSession: vi.fn() }));
vi.mock("@/app/api/auth/[...nextauth]/route", () => ({ authOptions: {} }));

import { PUBLIC_USER_SELECT } from "@/lib/publicUser";
import { lockedProjectSummary } from "@/lib/projectSummary";

const root = path.resolve(__dirname, "../../..");

describe("public user fields", () => {
  it("never include private fields", () => {
    for (const k of ["telephone", "start_date", "dl_status", "digest_email", "digest_line"]) {
      expect(Object.keys(PUBLIC_USER_SELECT)).not.toContain(k);
    }
  });

  it("pages that pass users to the browser select only public fields", () => {
    for (const f of [
      "src/app/(dashboard)/projects/page.tsx",
      "src/app/(dashboard)/projects/[id]/page.tsx",
      "src/app/(dashboard)/tasks/page.tsx",
      "src/app/(dashboard)/reports/page.tsx",
      "src/services/serverApi.ts",
    ]) {
      const src = fs.readFileSync(path.join(root, f), "utf8");
      expect(src, f).not.toMatch(/prisma\.user\.findMany\(\)/);
    }
  });
});

describe("locked (other-department) projects", () => {
  it("only carry the summary the list shows", () => {
    const out = lockedProjectSummary(
      {
        id: "p1",
        project_code: "26M001",
        project_name: "Line",
        client_name: "ACME",
        start_date: "2026-01-01",
        end_date: null,
        color: "#123456",
        manager_id: "u1",
        department: "PC",
        managers: [{ user_id: "u2" }],
        departments: [{ department_id: "PC" }],
        // ฟิลด์ที่ต้องไม่หลุด
        ...({ custom_columns: { budget: 1_000_000 }, progress: "45", project_email_update: "boss@co.th", customer_id: "c1" } as object),
      } as Parameters<typeof lockedProjectSummary>[0],
      "In Progress",
      [{ id: "d1", department_id: "PC" }]
    );
    expect(Object.keys(out).sort()).toEqual(
      ["_deptCodes", "_locked", "_managerIds", "client_name", "color", "end_date", "id", "project_code", "project_name", "start_date", "status"].sort()
    );
    expect(out._managerIds).toEqual(["u2", "u1"]);
  });
});

describe("no browser access to the database", () => {
  it("the app no longer ships a Supabase client with the anon key", () => {
    expect(fs.existsSync(path.join(root, "src/lib/supabase.ts"))).toBe(false);
    const src = fs.readFileSync(path.join(root, "src/components/tasks/TaskDiscussion.tsx"), "utf8");
    for (const used of ["@/lib/supabase", "@supabase/", "supabase.channel", "supabase.from"]) {
      expect(src).not.toContain(used);
    }
  });

  it("a migration enables RLS on every public table and revokes anon access", () => {
    const sql = fs.readFileSync(path.join(root, "prisma/migrations/7_enable_rls/migration.sql"), "utf8");
    expect(sql).toMatch(/ENABLE ROW LEVEL SECURITY/);
    expect(sql).toMatch(/REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon/);
    expect(sql).toMatch(/RAISE EXCEPTION/); // stops instead of locking the app out
  });
});
