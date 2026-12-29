// A throwaway Postgres with the real migrations, and the stand-in for Supabase in front of it. Nothing is left behind, and nothing is secret.
import { randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { standIn } from "./stand-in.mjs";

export const supabase = path.resolve(import.meta.dirname, "../../../supabase");
const read = (...file) => readFileSync(path.join(...file), "utf8");
const freePort = () => new Promise((done) => {
  const probe = net.createServer().listen(0, "127.0.0.1", () => { const { port } = probe.address(); probe.close(() => done(port)); });
});

/** Starts both. `env` is what the website needs to use them. */
export async function database() {
  const folder = mkdtempSync(path.join(tmpdir(), "cmux-wrapped-test-")), port = await freePort();
  const postgres = new EmbeddedPostgres({ databaseDir: path.join(folder, "data"), user: "postgres", password: "postgres", port,
    persistent: false, initdbFlags: ["--encoding=UTF8", "--locale=C"], onLog: () => {} });
  const keys = { secret: `sb_secret_${randomBytes(16).toString("hex")}`, publishable: `sb_publishable_${randomBytes(16).toString("hex")}` };
  process.on("exit", () => rmSync(folder, { recursive: true, force: true }));
  let api;
  const stop = async () => {
    await api?.stop();
    await postgres.stop();
  };
  try {
    await postgres.initialise();
    await postgres.start();
    const place = { host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "postgres" };
    const client = new pg.Client(place);
    client.on("error", () => {}); // If a migration or access.sql fails, stopping Postgres mustn't hide why.
    await client.connect();
    await client.query(read(import.meta.dirname, "boot.sql"));
    for (const file of readdirSync(path.join(supabase, "migrations")).sort()) await client.query(read(supabase, "migrations", file));
    await client.query(read(supabase, "tests/access.sql"));
    await client.end();
    api = await standIn(place, keys);
  } catch (error) {
    await stop();
    throw error;
  }
  return { stop, env: { SUPABASE_URL: api.url, SUPABASE_SECRET_KEY: keys.secret, SUPABASE_PUBLISHABLE_KEY: keys.publishable,
    IP_HASH_SECRET: randomBytes(32).toString("hex"), BOARDS_ENABLED: "1", NEXT_TELEMETRY_DISABLED: "1" } };
}
