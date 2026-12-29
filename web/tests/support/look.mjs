// The built app at http://localhost:3000 with invented data, for looking at the pages by hand. Run: npm run build && node tests/support/look.mjs
// Prints two claim links. Signing in needs no account: the stand-in says yes at once. Ctrl+C stops it all and leaves nothing behind.
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { database } from "./database.mjs";

const web = path.resolve(import.meta.dirname, "../.."), port = process.env.PORT ?? "3000", site = `http://localhost:${port}`;
const hash = (text) => createHash("sha256").update(text).digest("hex");
const { env, stop } = await database();
const upload = JSON.parse(readFileSync(path.join(web, "../tests/share-example.json"), "utf8"));
for (let i = 0; i < 2; i++) {
  const claim = randomBytes(32).toString("base64url");
  const reply = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/save_share`, { method: "POST", headers: { apikey: env.SUPABASE_SECRET_KEY }, body: JSON.stringify(
    { p_id: randomBytes(9).toString("base64url"), p_edit_hash: hash(randomBytes(32)), p_payload: upload, p_claim_hash: hash(claim) }) });
  if (!reply.ok) throw new Error(await reply.text());
  console.log(`${site}/claim#${claim}`);
}
const app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "localhost", "-p", port], { cwd: web, env: { ...process.env, ...env, SITE_URL: site }, stdio: "inherit" });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => app.kill());
app.on("close", stop);
