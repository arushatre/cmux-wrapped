// Builds the app, then runs every test against a throwaway database.
import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { database, supabase } from "./database.mjs";

const web = path.resolve(import.meta.dirname, "../..");
const run = (args, env) => new Promise((done) => {
  const child = spawn(process.execPath, args, { cwd: web, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (text) => { output += text; });
  child.on("close", (code) => done({ code, output }));
});

await import("../../scripts/copy-deck.mjs");
const { env, stop } = await database();
env.SITE_URL = "https://wrapped.example";
let failed = true;
try {
  // Once and first, because two of the test files run the built app.
  const build = await run(["node_modules/next/dist/bin/next", "build"], env);
  if (build.code) throw new Error(`the build failed:\n${build.output}`);
  // The condition is what Next.js sets for server code. Without it, "server-only" refuses to load.
  const server = ["--conditions=react-server", "--test"], buttons = "buttons.test.ts";
  const others = readdirSync(path.join(web, "tests")).filter((file) => file.endsWith(".test.ts") && file !== buttons);
  const jobs = {
    types: ["node_modules/typescript/bin/tsc", "--noEmit", "--incremental", "false"],
    database: ["--test", path.join(supabase, "tests/security.test.mjs")],
    web: [...server, ...others.map((file) => `tests/${file}`)],
  };
  const report = async ([job, args]) => {
    const { code, output } = await run(args, env);
    console.log(`\n== ${job}: ${code ? "FAILED" : "passed"}\n${output}`);
    return code;
  };
  const results = await Promise.all(Object.entries(jobs).map(report));
  // Alone and last: one of the others builds the app again, and on GitHub's small Macs Chrome then stood still for half a minute.
  results.push(await report(["buttons", [...server, `tests/${buttons}`]]));
  failed = results.some(Boolean);
} finally {
  await stop();
}
process.exitCode = failed ? 1 : 0;
