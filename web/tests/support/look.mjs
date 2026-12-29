// The built app at http://localhost:3000 with invented data, for looking at the pages by hand. Run: npm run build && node --conditions=react-server tests/support/look.mjs
// Prints two claim links and an invite to a friend board that has six people on it, and puts a dozen invented people on the boards (or as many as PEOPLE says). Signing in needs no account: the stand-in says yes at once. Ctrl+C stops it all and leaves nothing behind.
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { weekKey, yearKey } from "../../lib/upload.ts";
import { database } from "./database.mjs";

const web = path.resolve(import.meta.dirname, "../.."), port = process.env.PORT ?? "3000", site = `http://localhost:${port}`;
const hash = (text) => createHash("sha256").update(text).digest("hex");
const { env, stop } = await database();
const upload = JSON.parse(readFileSync(path.join(web, "../tests/share-example.json"), "utf8"));
const send = async (place, body) => {
  const reply = await fetch(`${env.SUPABASE_URL}/${place}`, { method: "POST", headers: { apikey: env.SUPABASE_SECRET_KEY }, body: JSON.stringify(body) });
  if (!reply.ok) throw new Error(await reply.text());
  return reply.json();
};
const share = async (payload) => {
  const claim = randomBytes(32).toString("base64url");
  await send("rest/v1/rpc/save_share", { p_id: randomBytes(9).toString("base64url"), p_edit_hash: hash(randomBytes(32)), p_payload: payload, p_claim_hash: hash(claim) });
  return claim;
};
for (let i = 0; i < 2; i++) console.log(`${site}/claim#${await share(upload)}`);

const now = Date.now(), text = (at) => new Date(at).toISOString().slice(0, 10), today = text(now), monday = now - ((new Date(now).getUTCDay() + 6) % 7) * 864e5;
const NAMES = ["pane-lord", "a-username-that-is-as-long-as-they-gets", "tabitha", "mx-split", "K", "Closes-Nothing", "forty-tabs", "quietly-busy", "agent-wrangler", "ctrl-d", "one-more-prompt", "scrollback"];
const people = [];
for (let i = 0; i < Number(process.env.PEOPLE ?? NAMES.length); i++) {
  const { id } = await send("auth/v1/admin/users", { email: `${i}@example.com`, password: "invented" });
  const numbers = (days) => ({ focus_seconds: Math.round(days * 41000 * 0.93 ** i), prompts: Math.round(days * 700 * 0.9 ** ((i * 5) % 12)) + 1, peak_workspaces: 2 + ((i * 7) % 23), agents_at_once: 1 + ((i * 5) % 9) });
  const period = (key, from, to, days) => ({ key, from, to, ...numbers(days) });
  people.push(id);
  await send("rest/v1/profiles", { id, github_id: 9_000_000_000 + i, username: (NAMES[i] ?? `invented-${i}`).slice(0, 39) });
  const claim = await share({ ...upload, periods: [period(weekKey(now), text(monday), today, (now - monday) / 864e5 + 0.5),
    period(weekKey(now - 7 * 864e5), text(monday - 7 * 864e5), text(monday - 864e5), 7), period(yearKey(now), `${today.slice(0, 4)}-01-01`, today, 20)] });
  await send("rest/v1/rpc/claim_share", { p_claim_hash: hash(claim), p_profile_id: id, p_public: true });
}
if (people.length) {
  const invite = randomBytes(32).toString("base64url"), [owner, ...others] = people, { id: quiet } = await send("auth/v1/admin/users", { email: "quiet@example.com", password: "invented" });
  await send("rest/v1/profiles", { id: quiet, github_id: 9_100_000_000, username: "has-no-numbers" });
  await send("rest/v1/rpc/create_board", { p_id: randomBytes(9).toString("base64url"), p_owner_id: owner, p_invite_hash: hash(invite) });
  for (const id of [...others.slice(0, 4), quiet]) await send("rest/v1/rpc/join_board", { p_invite_hash: hash(invite), p_profile_id: id });
  console.log(`${site}/join#${invite}`);
}
rmSync(path.join(web, ".next/cache/fetch-cache"), { recursive: true, force: true }); // Boards from the last time.
const app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "localhost", "-p", port], { cwd: web, env: { ...process.env, ...env, SITE_URL: site }, stdio: "inherit" });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => app.kill());
app.on("close", stop);
