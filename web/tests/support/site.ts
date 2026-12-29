// Starts the built app, which run.mjs has made, and makes the invented data that tests send to it.
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import net from "node:net";
import path from "node:path";
import { after } from "node:test";

export const web = path.resolve(import.meta.dirname, "../.."), next = path.join(web, "node_modules/next/dist/bin/next");
const running: ChildProcess[] = [];
after(() => running.forEach((child) => child.kill()));
export type Site = { url: string; log: () => string };

export const freePort = () => new Promise<number>((done) => {
  const probe = net.createServer().listen(0, "127.0.0.1", () => { const { port } = probe.address() as net.AddressInfo; probe.close(() => done(port)); });
});
export async function start(env: Record<string, string> = {}): Promise<Site> {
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
/** The count starts again on the hour, so a test that fills it up waits if the hour is about to end. */
export async function sameHour() {
  const minute = 60_000, left = 60 * minute - (Date.now() % (60 * minute));
  if (left < 5000) await new Promise((done) => setTimeout(done, left));
}
