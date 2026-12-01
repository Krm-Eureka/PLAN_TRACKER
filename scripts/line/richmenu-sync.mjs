// Link the main (6-button) rich menu to every connected, non-suspended LINE account,
// and remove per-user menus from suspended accounts.
//   node scripts/line/richmenu-sync.mjs <MAIN_RICH_MENU_ID>
// Reads LINE_CHANNEL_ACCESS_TOKEN and SUPABASE_POSTGRES_URL_NON_POOLING from .env.local / .env (never printed).
import fs from "fs";
import pg from "pg";

const mainId = process.argv[2] || process.env.MAIN_RICH_MENU_ID;
if (!mainId) {
  console.error("Usage: node scripts/line/richmenu-sync.mjs <MAIN_RICH_MENU_ID>");
  process.exit(1);
}
const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "");
const env = read(".env.local") + "\n" + read(".env");
const get = (k) => (env.match(new RegExp(`^${k}=(.*)$`, "m")) || [])[1]?.trim().replace(/^"|"$/g, "");
const token = get("LINE_CHANNEL_ACCESS_TOKEN");
const dbUrl = get("SUPABASE_POSTGRES_URL_NON_POOLING");
if (!token || !dbUrl) throw new Error("LINE_CHANNEL_ACCESS_TOKEN / SUPABASE_POSTGRES_URL_NON_POOLING not found");
const auth = { Authorization: `Bearer ${token}` };

const db = new pg.Client({ connectionString: dbUrl.replace(/[?&]sslmode=[^&]*/, ""), ssl: { rejectUnauthorized: false } });
await db.connect();
const rows = (await db.query(`select line_user_id, suspended_at from "LineAccount"`)).rows;
await db.end();

let linked = 0, unlinked = 0, failed = 0;
for (const r of rows) {
  const url = r.suspended_at
    ? `https://api.line.me/v2/bot/user/${r.line_user_id}/richmenu`
    : `https://api.line.me/v2/bot/user/${r.line_user_id}/richmenu/${mainId}`;
  const res = await fetch(url, { method: r.suspended_at ? "DELETE" : "POST", headers: auth });
  if (res.ok || (r.suspended_at && res.status === 404)) r.suspended_at ? unlinked++ : linked++;
  else failed++;
}
console.log(`accounts: ${rows.length} · main menu linked: ${linked} · suspended (default menu): ${unlinked} · failed: ${failed}`);
