// Builds web/deck into the one file that the Python package ships: src/cmux_wrapped/deck.html, or the path given.
// That file is committed, because an install straight from GitHub never runs Node. Run it after any change to the deck: npm run deck
import { createHash } from "node:crypto";
import { globSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { build } from "vite";

const web = path.resolve(import.meta.dirname, ".."), deck = path.join(web, "deck");
const { output } = await build({ root: deck, configFile: false, logLevel: "warn", build: { write: false, assetsInlineLimit: Infinity, cssCodeSplit: false, target: "es2022",
  rolldownOptions: { input: path.join(deck, "main.tsx"), output: { format: "iife" } } } });
const only = (type, test) => { const [file, ...more] = output.filter((f) => f.type === type && test(f.fileName)); if (!file || more.length) throw new Error(`expected one ${type}`); return file; };
if (output.length !== 2) throw new Error(`expected a script and a style, not ${output.map((f) => f.fileName)}`);
// Inside a script element, these three would end it or change how it is read.
const script = only("chunk", (n) => n.endsWith(".js")).code.trim().replace(/<(?=\/script|script|!--)/gi, "\\x3C"), style = String(only("asset", (n) => n.endsWith(".css")).source).trim();
const sha = (text) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;

/** One hash of everything the file is made from. tests/test_deck.py works it out again, and fails if the committed file is older. */
const source = createHash("sha256");
for (const name of [...globSync("deck/**/*.{ts,tsx,css,html,woff2}", { cwd: web }), "scripts/build-deck.mjs", "package.json"].sort()) source.update(`${name}\0${createHash("sha256").update(readFileSync(path.join(web, name))).digest("hex")}\n`);

const parts = { POLICY: `default-src 'none'; script-src ${sha(script)}; style-src ${sha(style)}; font-src data:; img-src data: blob:; base-uri 'none'; form-action 'none'`, SOURCE: source.digest("hex"), STYLE: style, SCRIPT: script };
const page = readFileSync(path.join(deck, "index.html"), "utf8").replace(/__(POLICY|SOURCE|STYLE|SCRIPT)__/g, (_, part) => parts[part]);
writeFileSync(process.argv[2] ?? path.join(web, "../src/cmux_wrapped/deck.html"), page);
console.log(`Built the deck: ${Math.round(page.length / 1024)} KB, of which script ${Math.round(script.length / 1024)} and style with fonts ${Math.round(style.length / 1024)}.`);
