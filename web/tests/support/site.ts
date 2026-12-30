// Starts the built app, which run.mjs has made, and makes the invented data that tests send to it.
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after } from "node:test";
import { pathToFileURL } from "node:url";

export const web = path.resolve(import.meta.dirname, "../.."), next = path.join(web, "node_modules/next/dist/bin/next");
const running: ChildProcess[] = [];
after(() => running.forEach((child) => child.kill()));
export type Site = { url: string; log: () => string };

export const freePort = () => new Promise<number>((done) => {
  const probe = net.createServer().listen(0, "127.0.0.1", () => { const { port } = probe.address() as net.AddressInfo; probe.close(() => done(port)); });
});
export async function start(env: Record<string, string> = {}, app = web): Promise<Site> {
  const port = await freePort();
  const child = spawn(process.execPath, [next, "start", "-H", "127.0.0.1", "-p", String(port)], { cwd: app, env: { ...process.env, NODE_OPTIONS: "", ...env } });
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

export const newToken = () => randomBytes(32).toString("base64url");
/** A new address each time, unless a test is about the rate limit. */
export const address = () => `2001:db8:${randomBytes(2).toString("hex")}:${randomBytes(2).toString("hex")}::1`;
/** Today's numbers, because the server runs on the real clock. */
const day = new Date().toISOString().slice(0, 10);
export function upload(prompts = 5) {
  const days = { from: day, to: day }, numbers = { prompts };
  return { schema_version: 1, deck: { range: days, ranges: { prompts: days }, personality: "regular", agents: ["claude"], stats: numbers },
    periods: [{ key: `year:${day.slice(0, 4)}`, ...days, ...numbers }] };
}
const folder = mkdtempSync(path.join(tmpdir(), "cmux-wrapped-site-"));
after(() => rmSync(folder, { recursive: true }));
/** A copy of the built app with a cache of its own. Public boards are the same for every test file, unlike links. */
export function copy(): string {
  const app = path.join(folder, "app"), cache = path.join(web, ".next/cache");
  for (const name of [".next", "lib", "deck", "next.config.ts", "package.json", "tsconfig.json"]) cpSync(path.join(web, name), path.join(app, name), { recursive: true, filter: (file) => file !== cache });
  for (const name of ["made", "node_modules", "public"]) symlinkSync(path.join(web, name), path.join(app, name));
  return app;
}
/** Stands between a server and the database: it counts the questions, and can stop answering. */
export async function gate() {
  const state = { open: true, asked: [] as string[], url: "" };
  const server = http.createServer(async (request, response) => {
    state.asked.push(request.url!);
    if (!state.open) return request.socket.destroy();
    const { method, headers } = request, body = method === "GET" ? undefined : Buffer.concat(await request.toArray());
    const reply = await fetch(process.env.SUPABASE_URL + request.url!, { method, body, headers: { apikey: String(headers.apikey), authorization: headers.authorization ?? "" } });
    response.writeHead(reply.status).end(Buffer.from(await reply.arrayBuffer()));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  server.unref();
  state.url = `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`;
  return state;
}
/** A server with Next.js's own cache, which cache.mjs replaces, and a clock that can be moved. */
export async function keeping(database: { url: string }, env: Record<string, string> = {}, app = web) {
  const file = path.join(folder, randomBytes(4).toString("hex")), wind = (seconds: number) => writeFileSync(file, String(seconds));
  wind(0);
  const on = await start({ SUPABASE_URL: database.url, CLOCK_FILE: file, NODE_OPTIONS: `--import=${pathToFileURL(path.join(import.meta.dirname, "clock.mjs"))}`, ...env }, app);
  return { ...on, wind };
}
/** Waits for `check`. If it never comes true, the error also has what `shown` gives. */
export async function until(what: string, check: () => unknown, shown?: () => unknown) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise((done) => setTimeout(done, 50));
  }
  throw new Error(`never happened: ${what}${shown ? `\nshown instead: ${await shown()}` : ""}`);
}
/** The count starts again on the hour, so a test that fills it up waits if the hour is about to end. */
export async function sameHour() {
  const minute = 60_000, left = 60 * minute - (Date.now() % (60 * minute));
  if (left < 5000) await new Promise((done) => setTimeout(done, left));
}
