// Copies the deck, the sample deck and its picture from the rest of the repo, and the fonts to where pages load them, and makes the stylesheet. Runs before every build.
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
// The pages that aren't rebuilt yet still use these two. The fonts' licences go wherever they do.
for (const font of ["display.woff2", "text.woff2"]) copyFileSync(`${web}/old/${font}`, `${web}/public/${font}`);
writeFileSync(`${web}/public/OFL.txt`, [`${web}/old/OFL.txt`, `${repo}/src/cmux_wrapped/assets/OFL.txt`].map((file) => readFileSync(file, "utf8")).join("\n\n"));

// One file with a fixed name, because route handlers can't ask Next.js what it called a stylesheet.
// shortcut: `next dev` doesn't watch it. Run this again after using a new class, or move it into Next.js once no page is a route handler.
const { output } = await build({ root: web, configFile: false, logLevel: "warn", plugins: [tailwind()], build: { write: false, rolldownOptions: { input: `${web}/components/look.css` } } });
const look = String(output.find(({ fileName }) => fileName.endsWith(".css")).source).trim();
writeFileSync(`${web}/public/look.css`, look);
// The same with its fonts inside, for the error pages under /s/, where the policy lets nothing load.
writeFileSync(`${web}/made/alone.css`, look.replace(/url\(\/(geist[\w-]*\.woff2)\)/g, (_, font) => `url(data:font/woff2;base64,${readFileSync(`${web}/deck/fonts/${font}`, "base64")})`));
