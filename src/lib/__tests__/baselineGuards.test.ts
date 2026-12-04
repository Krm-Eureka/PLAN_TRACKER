import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { projectPayload, taskPayload } from "@/lib/validation";

/**
 * Baseline (เฟส 5): คอลัมน์ baseline_* เขียนได้ที่ baselineService ที่เดียว
 * reschedule / แก้งาน / ลากแท่ง Gantt / แก้โปรเจกต์ ต้องไม่แตะ (route ใช้ field ที่ระบุชื่อเท่านั้น)
 */
const ROOT = join(__dirname, "..", "..");
const SERVER_DIRS = [join(ROOT, "app", "api"), join(ROOT, "lib")];
const ALLOWED = new Set(["lib/baselineService.ts"]);
const BASELINE_FIELD = /\bbaseline_(start_date|end_date|due_date|version|set_at|set_by)\b/;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === "__tests__" ? [] : walk(p);
    return /\.tsx?$/.test(name) ? [p] : [];
  });
}

describe("baseline write guard", () => {
  it("only baselineService mentions baseline_* columns on the server", () => {
    const offenders = SERVER_DIRS.flatMap(walk)
      .map((p) => relative(ROOT, p).split(sep).join("/"))
      .filter((rel) => !ALLOWED.has(rel) && BASELINE_FIELD.test(readFileSync(join(ROOT, rel), "utf8")));
    expect(offenders).toEqual([]);
  });

  it("task and project payloads do not declare baseline fields", () => {
    const keys = [...Object.keys(taskPayload.shape), ...Object.keys(projectPayload.shape)];
    expect(keys.filter((k) => k.startsWith("baseline"))).toEqual([]);
  });
});
