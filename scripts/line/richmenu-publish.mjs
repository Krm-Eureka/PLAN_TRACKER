// Publish scripts/line/richmenu.json + richmenu.png as the default LINE rich menu.
// Usage (from it-tracker/): node scripts/line/richmenu-publish.mjs
// Reads LINE_CHANNEL_ACCESS_TOKEN from .env.local or .env (never printed).
import fs from "fs";
import path from "path";
const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "");
const env = read(".env.local") + "\n" + read(".env");
const token = (env.match(/^LINE_CHANNEL_ACCESS_TOKEN=(.*)$/m) || [])[1]?.trim().replace(/^"|"$/g, "");
if (!token) throw new Error("LINE_CHANNEL_ACCESS_TOKEN not found");
const auth = { Authorization: `Bearer ${token}` };
const dir = path.join("scripts", "line");
// richmenu.jpg (designed artwork) wins over the generated richmenu.png
const imageFile = fs.existsSync(path.join(dir, "richmenu.jpg")) ? path.join(dir, "richmenu.jpg") : path.join(dir, "richmenu.png");

const list = await fetch("https://api.line.me/v2/bot/richmenu/list", { headers: auth }).then((r) => r.json());
console.log("existing API rich menus:", (list.richmenus || []).map((m) => m.name).join(", ") || "none");

const def = JSON.parse(fs.readFileSync(path.join(dir, "richmenu.json"), "utf8"));
const created = await fetch("https://api.line.me/v2/bot/richmenu", {
  method: "POST",
  headers: { ...auth, "Content-Type": "application/json" },
  body: JSON.stringify(def),
}).then(async (r) => ({ ok: r.ok, body: await r.json() }));
if (!created.ok) throw new Error("create failed: " + JSON.stringify(created.body));
const id = created.body.richMenuId;
console.log("created", id);

const up = await fetch(`https://api-data.line.me/v2/bot/richmenu/${id}/content`, {
  method: "POST",
  headers: { ...auth, "Content-Type": imageFile.endsWith(".jpg") ? "image/jpeg" : "image/png" },
  body: fs.readFileSync(imageFile),
});
if (!up.ok) throw new Error("image upload failed: " + (await up.text()));
console.log("image uploaded");

const setDef = await fetch(`https://api.line.me/v2/bot/user/all/richmenu/${id}`, { method: "POST", headers: auth });
if (!setDef.ok) throw new Error("set default failed: " + (await setDef.text()));
const check = await fetch("https://api.line.me/v2/bot/user/all/richmenu", { headers: auth }).then((r) => r.json());
console.log("default rich menu:", check.richMenuId === id ? "set" : JSON.stringify(check));

// Remove older menus created by this script (same name), keep the new one
for (const m of list.richmenus || []) {
  if (m.name === def.name && m.richMenuId !== id) {
    await fetch(`https://api.line.me/v2/bot/richmenu/${m.richMenuId}`, { method: "DELETE", headers: auth });
    console.log("removed old", m.richMenuId);
  }
}
