// The built app, as it will run: its headers, the health check, its logs, and what reaches the browser.
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { after, before, test } from "node:test";
import { db } from "../lib/db.ts";

const web = path.resolve(import.meta.dirname, ".."), next = path.join(web, "node_modules/next/dist/bin/next");
const running: ChildProcess[] = [];
let site: { url: string; log: () => string };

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
  site = await start();
});
after(() => running.forEach((child) => child.kill()));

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
  for (const value of [token, "body-marker", process.env.SUPABASE_SECRET_KEY!, process.env.IP_HASH_SECRET!]) assert(!site.log().includes(value));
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
    const files = ["db", "http", "limit"];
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
