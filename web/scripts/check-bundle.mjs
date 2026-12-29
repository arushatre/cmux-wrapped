// Fails if a server setting's name or value is in anything the browser can download. Runs after every build.
import { existsSync, globSync, readFileSync } from "node:fs";

const out = process.argv[2] ?? ".next";
const names = ["SUPABASE_SECRET_KEY", "SUPABASE_PUBLISHABLE_KEY", "SUPABASE_URL", "IP_HASH_SECRET"];
const wanted = ["sb_secret_", "sb_publishable_", ...names, ...names.map((name) => process.env[name]).filter(Boolean)];
if (!existsSync(`${out}/static`)) throw new Error(`No build found in ${out}.`);

// Scripts and styles, plus the pages Next.js rendered ahead of time.
const files = [`${out}/static/**/*`, `${out}/server/{app,pages}/**/*.{html,rsc,body,meta}`]
  .flatMap((pattern) => globSync(pattern, { withFileTypes: true })).filter((f) => f.isFile()).map((f) => `${f.parentPath}/${f.name}`);
const leaks = files.filter((file) => { const text = readFileSync(file, "latin1"); return wanted.some((w) => text.includes(w)); });
if (!files.length || leaks.length) {
  console.error(leaks.length ? `Server settings found in browser files:\n${leaks.join("\n")}` : "There were no browser files to check.");
  process.exit(1);
}
console.log(`Checked ${files.length} browser files: no server settings in them.`);
