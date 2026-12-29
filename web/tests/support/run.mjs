// Runs every test against a throwaway Postgres in a temporary folder. Nothing is left behind, and nothing is secret.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { standIn } from "./stand-in.mjs";

const web = path.resolve(import.meta.dirname, "../.."), supabase = path.resolve(web, "../supabase");
const read = (...file) => readFileSync(path.join(...file), "utf8");
const freePort = () => new Promise((done) => {
  const probe = net.createServer().listen(0, "127.0.0.1", () => { const { port } = probe.address(); probe.close(() => done(port)); });
});
const run = (args, env) => new Promise((done) => {
  const child = spawn(process.execPath, args, { cwd: web, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (text) => { output += text; });
  child.on("close", (code) => done({ code, output }));
});

await import("../../scripts/copy-deck.mjs");
const folder = mkdtempSync(path.join(tmpdir(), "cmux-wrapped-test-")), port = await freePort();
const postgres = new EmbeddedPostgres({ databaseDir: path.join(folder, "data"), user: "postgres", password: "postgres", port,
  persistent: false, initdbFlags: ["--encoding=UTF8", "--locale=C"], onLog: () => {} });
const keys = { secret: `sb_secret_${randomBytes(16).toString("hex")}`, publishable: `sb_publishable_${randomBytes(16).toString("hex")}` };
let api, failed = true;
try {
  await postgres.initialise();
  await postgres.start();
  const database = { host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "postgres" };
  const client = new pg.Client(database);
  await client.connect();
  await client.query(read(import.meta.dirname, "boot.sql"));
  for (const file of readdirSync(path.join(supabase, "migrations")).sort()) await client.query(read(supabase, "migrations", file));
  await client.query(read(supabase, "tests/access.sql"));
  await client.end();
  api = await standIn(database, keys);

  const env = { SUPABASE_URL: api.url, SUPABASE_SECRET_KEY: keys.secret, SUPABASE_PUBLISHABLE_KEY: keys.publishable,
    IP_HASH_SECRET: randomBytes(32).toString("hex"), SITE_URL: "https://wrapped.example", NEXT_TELEMETRY_DISABLED: "1" };
  const jobs = {
    types: ["node_modules/typescript/bin/tsc", "--noEmit", "--incremental", "false"],
    database: ["--test", path.join(supabase, "tests/security.test.mjs")],
    // The condition is what Next.js sets for server code. Without it, "server-only" refuses to load.
    web: ["--conditions=react-server", "--test", "tests/*.test.ts"],
  };
  const results = await Promise.all(Object.entries(jobs).map(async ([job, args]) => {
    const { code, output } = await run(args, env);
    console.log(`\n== ${job}: ${code ? "FAILED" : "passed"}\n${output}`);
    return code;
  }));
  failed = results.some(Boolean);
} finally {
  await api?.stop();
  await postgres.stop();
  rmSync(folder, { recursive: true, force: true });
}
process.exitCode = failed ? 1 : 0;
