// Publish a LINE rich menu.
//   node scripts/line/richmenu-publish.mjs --kind main     6 buttons (richmenu.json + richmenu.jpg/png), linked per user
//   node scripts/line/richmenu-publish.mjs --kind default  2 buttons (richmenu-default.json + richmenu-default.jpg), OA default
// Prints the new rich menu ID — set it on Vercel as MAIN_RICH_MENU_ID / DEFAULT_RICH_MENU_ID and redeploy.
// After publishing a new main menu, run richmenu-sync.mjs so linked people get it.
// Reads LINE_CHANNEL_ACCESS_TOKEN from .env.local or .env (never printed).
import fs from "fs";
import path from "path";

const kind = process.argv.includes("--kind") ? process.argv[process.argv.indexOf("--kind") + 1] : "";
if (!["main", "default"].includes(kind)) {
  console.error("Usage: node scripts/line/richmenu-publish.mjs --kind main|default");
  process.exit(1);
}
const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "");
const env = read(".env.local") + "\n" + read(".env");
const token = (env.match(/^LINE_CHANNEL_ACCESS_TOKEN=(.*)$/m) || [])[1]?.trim().replace(/^"|"$/g, "");
if (!token) throw new Error("LINE_CHANNEL_ACCESS_TOKEN not found");
const auth = { Authorization: `Bearer ${token}` };
const dir = path.join("scripts", "line");

const defFile = path.join(dir, kind === "main" ? "richmenu.json" : "richmenu-default.json");
const imageCandidates = kind === "main" ? ["richmenu.jpg", "richmenu.png"] : ["richmenu-default.jpg", "richmenu-default.png"];
const imageFile = imageCandidates.map((f) => path.join(dir, f)).find((f) => fs.existsSync(f));
if (!imageFile) throw new Error(`Missing image: ${imageCandidates.join(" or ")} in ${dir}`);

const list = await fetch("https://api.line.me/v2/bot/richmenu/list", { headers: auth }).then((r) => r.json());
const def = JSON.parse(fs.readFileSync(defFile, "utf8"));

const created = await fetch("https://api.line.me/v2/bot/richmenu", {
  method: "POST",
  headers: { ...auth, "Content-Type": "application/json" },
  body: JSON.stringify(def),
}).then(async (r) => ({ ok: r.ok, body: await r.json() }));
if (!created.ok) throw new Error("create failed: " + JSON.stringify(created.body));
const id = created.body.richMenuId;

const up = await fetch(`https://api-data.line.me/v2/bot/richmenu/${id}/content`, {
  method: "POST",
  headers: { ...auth, "Content-Type": imageFile.endsWith(".png") ? "image/png" : "image/jpeg" },
  body: fs.readFileSync(imageFile),
});
if (!up.ok) throw new Error("image upload failed: " + (await up.text()));

if (kind === "default") {
  const setDef = await fetch(`https://api.line.me/v2/bot/user/all/richmenu/${id}`, { method: "POST", headers: auth });
  if (!setDef.ok) throw new Error("set default failed: " + (await setDef.text()));
}

// Remove older menus with the same name (people linked to an old main menu are re-linked by richmenu-sync.mjs)
for (const m of list.richmenus || []) {
  if (m.name === def.name && m.richMenuId !== id) {
    await fetch(`https://api.line.me/v2/bot/richmenu/${m.richMenuId}`, { method: "DELETE", headers: auth });
    console.log("removed old", m.richMenuId);
  }
}

console.log(`${kind} rich menu published${kind === "default" ? " and set as default" : ""}`);
console.log(`${kind === "main" ? "MAIN_RICH_MENU_ID" : "DEFAULT_RICH_MENU_ID"}=${id}`);
