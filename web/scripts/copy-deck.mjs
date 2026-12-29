// Copies the deck, the sample deck and its picture from the rest of the repo, and the fonts to where pages load them, and makes the stylesheet and script. Runs before every build.
// On Vercel, the rest of the repo exists only with "Include source files outside of the Root Directory in the Build Step" switched on.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import tailwind from "@tailwindcss/vite";
import { build } from "vite";

const web = path.resolve(import.meta.dirname, ".."), repo = path.resolve(web, "..");
mkdirSync(`${web}/made`, { recursive: true });
copyFileSync(`${repo}/src/cmux_wrapped/deck.html`, `${web}/made/deck.html`);
copyFileSync(`${repo}/docs/demo.html`, `${web}/made/demo.html`);
copyFileSync(`${repo}/docs/sample.png`, `${web}/public/sample.png`);
copyFileSync(`${web}/components/icon.svg`, `${web}/public/icon.svg`);
for (const font of ["geist.woff2", "geist-mono.woff2"]) copyFileSync(`${web}/deck/fonts/${font}`, `${web}/public/${font}`);
copyFileSync(`${repo}/src/cmux_wrapped/assets/OFL.txt`, `${web}/public/OFL.txt`); // The fonts' licence goes wherever they do.

// Files with fixed names, because route handlers can't ask Next.js what it called them.
// shortcut: `next dev` doesn't watch them. Run this again after a change to client/ or a new class, or move them into Next.js once no page is a route handler.
const make = async (input, options) => (await build({ root: web, configFile: false, logLevel: "warn", plugins: [tailwind()], build: { write: false, target: "es2022", rolldownOptions: { input: `${web}/${input}`, ...options } } })).output;
const [{ code }] = await make("client/main.ts", { output: { format: "iife" } });
writeFileSync(`${web}/public/page.js`, code);
const look = String((await make("components/look.css")).find(({ fileName }) => fileName.endsWith(".css")).source).trim();
writeFileSync(`${web}/public/look.css`, look);
// The same with its fonts inside, for the error pages under /s/, where the policy lets nothing load.
writeFileSync(`${web}/made/alone.css`, look.replace(/url\(\/(geist[\w-]*\.woff2)\)/g, (_, font) => `url(data:font/woff2;base64,${readFileSync(`${web}/deck/fonts/${font}`, "base64")})`));
