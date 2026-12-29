// The built app, as it will run: the share API, its headers, the health check, its logs, and what reaches the browser.
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { db, rpc } from "../lib/db.ts";
import { hashToken, MAX_BODY, shareId } from "../lib/http.ts";

const web = path.resolve(import.meta.dirname, ".."), next = path.join(web, "node_modules/next/dist/bin/next");
const running: ChildProcess[] = [];
type Site = { url: string; log: () => string };
let site: Site;
// The stand-in cache writes down what it is asked to clear, and fails while the file `broken` exists.
const cache = mkdtempSync(path.join(tmpdir(), "cmux-wrapped-cache-")), broken = path.join(cache, "broken");

const freePort = () => new Promise<number>((done) => {
  const probe = net.createServer().listen(0, "127.0.0.1", () => { const { port } = probe.address() as net.AddressInfo; probe.close(() => done(port)); });
});
async function start(env: Record<string, string> = {}) {
  const port = await freePort();
  const child = spawn(process.execPath, [next, "start", "-H", "127.0.0.1", "-p", String(port)], { cwd: web, env: { ...process.env, NODE_OPTIONS: "", ...env } });
  running.push(child);
  let log = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (text) => { log += text; });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    if (await fetch(url).then(() => true, () => false)) return { url, log: () => log };
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error(`the server didn't start:\n${log}`);
}
const node = (args: string[], env = {}) => spawnSync(process.execPath, args, { cwd: web, encoding: "utf8", env: { ...process.env, NODE_OPTIONS: "", ...env } });

before(async () => {
  const build = node([next, "build"]);
  assert.equal(build.status, 0, build.stdout + build.stderr);
  site = await start({ CACHE_FOLDER: cache, NODE_OPTIONS: `--import=${pathToFileURL(path.join(import.meta.dirname, "support/cache.mjs"))}` });
});
after(() => {
  running.forEach((child) => child.kill());
  rmSync(cache, { recursive: true });
});

const newToken = () => randomBytes(32).toString("base64url");
/** A new address each time, unless a test is about the rate limit. */
const address = () => `2001:db8:${randomBytes(2).toString("hex")}:${randomBytes(2).toString("hex")}::1`;
/** Today's numbers, because the server runs on the real clock. */
const day = new Date().toISOString().slice(0, 10);
function upload(prompts = 5) {
  const days = { from: day, to: day }, numbers = { prompts };
  return { schema_version: 1, deck: { range: days, ranges: { prompts: days }, personality: "regular", agents: ["claude"], stats: numbers },
    periods: [{ key: `year:${day.slice(0, 4)}`, ...days, ...numbers }] };
}
async function call(method: string, token: string | null, { id = shareId(token ?? newToken()), body = method === "PUT" ? JSON.stringify(upload()) : undefined,
  ip = address(), on = site, headers = {} }: { id?: string; body?: string; ip?: string; on?: Site; headers?: Record<string, string> } = {}) {
  const reply = await fetch(`${on.url}/api/shares/${id}`, { method, body,
    headers: { "x-forwarded-for": ip, ...(token !== null && { authorization: `Bearer ${token}` }), ...headers } });
  const text = await reply.text(), data = text ? JSON.parse(text) : null;
  assert.equal(reply.headers.get("cache-control"), "no-store");
  if (reply.status >= 300) assert.deepEqual([Object.keys(data), typeof data.error], [["error"], "string"]);
  return { status: reply.status, data };
}
const row = async (id: string) => (await db("GET", `shares?id=eq.${id}&select=*`))[0];
const cleared = (id: string) => (existsSync(`${cache}/cleared`) ? readFileSync(`${cache}/cleared`, "utf8") : "").split("\n").filter((tag) => tag.includes(id));
const TAGS = (id: string) => [`share:${id}`, `_N_T_/s/${id}`, `_N_T_/s/${id}/opengraph-image`];

test("a link is created, updated and deleted, and its page is cleared once each time", async () => {
  const token = newToken(), id = shareId(token);
  const first = await call("PUT", token, { headers: { "x-forwarded-host": "evil.example" } });
  assert.equal(first.status, 200);
  assert.deepEqual(Object.keys(first.data), ["url", "claim_url"]);
  assert.equal(first.data.url, `https://wrapped.example/s/${id}`);
  // What the command-line tool accepts.
  assert.match(first.data.claim_url, /^https:\/\/wrapped\.example\/claim#[A-Za-z0-9_=-]{1,200}$/);
  const claim = first.data.claim_url.split("#")[1], stored = await row(id);
  assert.deepEqual([stored.payload, stored.edit_hash, stored.claim_hash], [upload(), hashToken(token), hashToken(claim)]);
  assert(!JSON.stringify(stored).includes(token) && !JSON.stringify(stored).includes(claim), "a token is stored");
  assert.deepEqual(cleared(id), TAGS(id));

  const second = await call("PUT", token, { body: JSON.stringify(upload(9)) });
  assert.equal(second.data.url, first.data.url);
  assert.notEqual(second.data.claim_url, first.data.claim_url);
  assert.equal((await row(id)).payload.deck.stats.prompts, 9);
  assert.deepEqual(cleared(id), [...TAGS(id), ...TAGS(id)]);

  assert.deepEqual(await call("DELETE", token), { status: 204, data: null });
  assert.equal(await row(id), undefined);
  assert.deepEqual(await call("DELETE", token), { status: 204, data: null });
  assert.equal(cleared(id).length, 12, "deleting again clears again");
});

test("the claim link is offered only while the link is unclaimed", async () => {
  const token = newToken(), id = shareId(token), created = await call("PUT", token);
  const reply = await fetch(`${process.env.SUPABASE_URL}/auth/v1/admin/users`, { method: "POST",
    headers: { apikey: process.env.SUPABASE_SECRET_KEY! }, body: JSON.stringify({ email: `${id}@example.com`, password: "invented" }) });
  const { id: person } = await reply.json();
  await db("POST", "profiles", { id: person, github_id: randomBytes(5).readUInt32BE(), username: "invented" });
  assert.equal(await rpc("claim_share", { p_claim_hash: hashToken(created.data.claim_url.split("#")[1]), p_profile_id: person, p_public: false }), id);

  assert.deepEqual(await call("PUT", token, { body: JSON.stringify(upload(8)) }), { status: 200, data: { url: created.data.url } });
  assert.equal((await row(id)).claim_hash, null);
  assert.equal((await db("GET", `leaderboard_entries?share_id=eq.${id}`))[0].prompts, 8);
  assert.equal((await call("DELETE", token)).status, 204);
  assert.deepEqual(await db("GET", `leaderboard_entries?share_id=eq.${id}`), []);
});

test("nobody can change or delete a link without its own token", async () => {
  const token = newToken(), id = shareId(token);
  await call("PUT", token);
  const before = await row(id), seen = cleared(id).length;
  for (const method of ["PUT", "DELETE"]) {
    assert.equal((await call(method, null, { id })).status, 401);
    assert.equal((await call(method, "short", { id })).status, 401);
    assert.equal((await call(method, newToken(), { id })).status, 403);
    for (const bad of ["short", `${id}x`, "%2e%2e%2fshares1", "abc&id=neq.x"]) assert.equal((await call(method, token, { id: bad })).status, 404, bad);
  }
  assert.deepEqual([await row(id), cleared(id).length], [before, seen]);

  // Two tokens with one id would take a 72-bit collision, so this row is made by hand. The database has the last word.
  const other = newToken(), taken = shareId(other), theirs = hashToken(newToken());
  await rpc("save_share", { p_id: taken, p_edit_hash: theirs, p_payload: upload(), p_claim_hash: hashToken(newToken()) });
  assert.equal((await call("PUT", other)).status, 403);
  await call("DELETE", other);
  assert.equal((await row(taken)).edit_hash, theirs);
});

test("a bad upload is refused, and leaves the link as it was", async () => {
  const token = newToken(), id = shareId(token);
  await call("PUT", token);
  const before = await row(id);
  for (const [body, status] of [["", 400], ["{", 400], ["[]", 400], [JSON.stringify({ ...upload(), command: "ls" }), 400], [JSON.stringify(upload(5001)), 400],
    [JSON.stringify({ ...upload(), pad: "x".repeat(MAX_BODY) }), 413]] as const)
    assert.equal((await call("PUT", token, { body })).status, status, body.slice(0, 40));
  assert.deepEqual(await row(id), before);
});

test("an address gets 30 writes an hour, and badly formed requests cost none", async () => {
  const ip = address(), token = newToken(), id = shareId(token);
  const minute = 60_000, left = 60 * minute - (Date.now() % (60 * minute));
  if (left < 5000) await new Promise((done) => setTimeout(done, left)); // The count starts again on the hour.
  await call("PUT", token);
  for (let i = 0; i < 5; i++) await Promise.all([call("PUT", token, { ip, id: "short" }), call("PUT", null, { ip, id }), call("DELETE", newToken(), { ip, id })]);
  const replies = await Promise.all(Array.from({ length: 30 }, () => call("PUT", token, { ip, body: "{" })));
  assert(replies.every(({ status }) => status === 400));
  for (const method of ["PUT", "DELETE"]) assert.equal((await call(method, token, { ip })).status, 429);
  assert(await row(id));
  assert.equal((await call("DELETE", token)).status, 204, "another address isn't affected");
});

test("requests at the same moment leave a whole link or none", async () => {
  const token = newToken(), id = shareId(token);
  const shares = await Promise.all([1, 2, 3, 4].map((n) => call("PUT", token, { body: JSON.stringify(upload(n)) })));
  assert(shares.every(({ status }) => status === 200));
  assert([1, 2, 3, 4].includes((await row(id)).payload.deck.stats.prompts));
  const mixed = await Promise.all([call("PUT", token), call("DELETE", token), call("PUT", token), call("DELETE", token)]);
  assert.deepEqual(mixed.map(({ status }) => status), [200, 204, 200, 204]);
  assert.equal((await call("DELETE", token)).status, 204);
  assert.equal(await row(id), undefined);
});

test("with the database down, sharing and deleting say to try later", async () => {
  const token = newToken(), id = shareId(token), down = await start({ SUPABASE_URL: `http://127.0.0.1:${await freePort()}` });
  await call("PUT", token);
  for (const method of ["PUT", "DELETE"]) {
    const { status, data } = await call(method, token, { on: down });
    assert.equal(status, 503);
    assert.match(data.error, /Try again in a few minutes/);
  }
  assert(await row(id));
});

// Next.js clears after the reply is chosen, so lib/cache.ts reaches into its internals. If an upgrade moves them, this fails.
test("a page that couldn't be cleared is an error, and trying again works", async () => {
  const token = newToken(), id = shareId(token);
  try {
    for (const [method, done] of [["PUT", 200], ["DELETE", 204]] as const) {
      writeFileSync(broken, "");
      assert.equal((await call(method, token)).status, 500, `${method} hid a failed clear`);
      // The database went first. The other way round, a visit in between would store the old page again.
      assert.equal(Boolean(await row(id)), method === "PUT");
      rmSync(broken);
      assert.equal((await call(method, token)).status, done);
    }
  } finally {
    rmSync(broken, { force: true });
  }
  assert.deepEqual(cleared(id), [...TAGS(id), ...TAGS(id)]);
});

test("the health check asks the database, clears old rows, and is never cached", async () => {
  const day = 86400_000, key = (n: string) => `health:${n.repeat(64)}`;
  await db("POST", "rate_limits", [
    { key: key("a"), window_start: new Date(Date.now() - 2 * day).toISOString() },
    { key: key("b"), window_start: new Date(Date.now() - day / 2).toISOString() },
  ]);
  const reply = await fetch(`${site.url}/api/health`);
  assert.deepEqual([reply.status, await reply.json()], [200, { ok: true }]);
  assert.equal(reply.headers.get("cache-control"), "no-store");
  const kept = (await db("GET", "rate_limits?select=key")).map((row: { key: string }) => row.key);
  assert.deepEqual([kept.includes(key("a")), kept.includes(key("b"))], [false, true]);
});

test("the health check says 503 when the database is unreachable or refuses the key", async () => {
  const [gone, locked] = await Promise.all([start({ SUPABASE_URL: `http://127.0.0.1:${await freePort()}` }), start({ SUPABASE_SECRET_KEY: "sb_secret_wrong" })]);
  for (const broken of [gone, locked]) {
    const reply = await fetch(`${broken.url}/api/health`);
    assert.deepEqual([reply.status, await reply.json()], [503, { error: "The database didn't answer." }]);
    assert.equal(reply.headers.get("cache-control"), "no-store");
  }
});

test("every reply has the security headers", async () => {
  for (const place of ["/", "/api/health", "/s/abcdefghijkl", "/nothing/here"]) {
    const { headers } = await fetch(site.url + place), csp = headers.get("content-security-policy") ?? "";
    for (const rule of ["default-src 'self'", "script-src 'self';", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'self'"])
      assert(csp.includes(rule), `${place}: ${rule}`);
    assert(!/unsafe-(inline|eval)/.test(csp), place);
    assert.equal(headers.get("referrer-policy"), "no-referrer", place);
    assert.equal(headers.get("x-content-type-options"), "nosniff", place);
    assert.match(headers.get("strict-transport-security") ?? "", /max-age=\d{8}/, place);
    assert.equal(headers.get("x-powered-by"), null, place);
  }
});

test("private pages and links are kept out of search engines, and public pages are not", async () => {
  const robots = async (place: string) => (await fetch(site.url + place)).headers.get("x-robots-tag");
  for (const place of ["/s/abcdefghijkl", "/s/abcdefghijkl/opengraph-image", "/claim", "/join", "/boards/abcdefghijkl", "/account", "/api/health"])
    assert.equal(await robots(place), "noindex", place);
  for (const place of ["/", "/leaderboard", "/privacy", "/demo"]) assert.equal(await robots(place), null, place);
});

test("the server's own log holds no tokens, settings or bodies", async () => {
  const token = "t".repeat(43);
  await fetch(`${site.url}/api/health`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: "body-marker" });
  await fetch(`${site.url}/api/health`, { headers: { authorization: `Bearer ${token}` } });
  const { data } = await call("PUT", token);
  await call("PUT", token, { body: '{"body-marker":1}' });
  await call("DELETE", token);
  for (const value of [token, hashToken(token), shareId(token), data.claim_url.split("#")[1], "body-marker", process.env.SUPABASE_SECRET_KEY!, process.env.IP_HASH_SECRET!]) assert(!site.log().includes(value));
});

test("no server setting reaches the browser, and the check notices when one does", () => {
  const check = (...args: string[]) => node(["scripts/check-bundle.mjs", ...args]);
  assert.equal(check().status, 0, check().stderr);
  const fake = path.join(web, ".probe/leak");
  for (const leak of ["SUPABASE_SECRET_KEY", process.env.SUPABASE_SECRET_KEY!, process.env.IP_HASH_SECRET!, "sb_secret_x"]) {
    mkdirSync(`${fake}/static/chunks`, { recursive: true });
    writeFileSync(`${fake}/static/chunks/page.js`, `var a="${leak}"`);
    assert.equal(check(fake).status, 1, leak);
  }
  rmSync(fake, { recursive: true });
  mkdirSync(`${fake}/static`, { recursive: true });
  assert.equal(check(fake).status, 1, "a check of no files must not pass");
  rmSync(fake, { recursive: true });
});

test("browser code that imports the database module doesn't build", async () => {
  // Inside web/, so that it finds node_modules. The same page without the import must build, or this proves nothing.
  const build = (name: string, line: string) => {
    const probe = path.join(web, ".probe", name);
    mkdirSync(path.join(probe, "app"), { recursive: true });
    cpSync(path.join(web, "lib"), path.join(probe, "lib"), { recursive: true });
    writeFileSync(path.join(probe, "package.json"), '{"type":"module"}');
    writeFileSync(path.join(probe, "app/layout.jsx"), "export default ({ children }) => <html><body>{children}</body></html>;");
    writeFileSync(path.join(probe, "app/page.jsx"), `"use client";\n${line}\nexport default function Page() { return <p>{typeof db}</p>; }`);
    return new Promise<{ status: number | null; output: string }>((done) => {
      const child = spawn(process.execPath, [next, "build", probe], { cwd: web, env: { ...process.env, NODE_OPTIONS: "" } });
      let output = "";
      for (const stream of [child.stdout, child.stderr]) stream.on("data", (text) => { output += text; });
      child.on("close", (status) => done({ status, output }));
    });
  };
  try {
    const files = ["db", "http", "limit", "upload", "cache"];
    const [fine, ...refused] = await Promise.all([build("fine", "const db = 1;"),
      ...files.map((file) => build(file, `import * as db from "../lib/${file}.ts";`))]);
    assert.equal(fine.status, 0, fine.output);
    refused.forEach(({ status, output }, i) => {
      assert.notEqual(status, 0, `${files[i]}.ts was allowed into the browser`);
      assert.match(output, /server-only/, files[i]);
    });
  } finally {
    rmSync(path.join(web, ".probe"), { recursive: true, force: true });
  }
});
