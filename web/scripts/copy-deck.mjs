// Copies the sample deck and its picture out of docs/, and the fonts to where pages load them, and makes the stylesheet. Runs before every build.
// On Vercel, ../docs exists only with "Include source files outside of the Root Directory in the Build Step" switched on.
import { copyFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import tailwind from "@tailwindcss/vite";
import { build } from "vite";

const web = path.resolve(import.meta.dirname, "..");
// The other pages load the fonts as files.
for (const font of ["display.woff2", "text.woff2"]) copyFileSync(`${web}/old/${font}`, `${web}/public/${font}`);
copyFileSync(`${web}/old/OFL.txt`, `${web}/public/OFL.txt`); // The fonts' licence goes wherever they do.
copyFileSync(`${web}/../docs/demo.html`, `${web}/old/demo.html`);
copyFileSync(`${web}/../docs/sample.png`, `${web}/public/sample.png`);
for (const font of ["geist.woff2", "geist-mono.woff2"]) copyFileSync(`${web}/deck/fonts/${font}`, `${web}/public/${font}`);

// One file with a fixed name, because route handlers can't ask Next.js what it called a stylesheet.
// shortcut: `next dev` doesn't watch it. Run this again after using a new class, or move it into Next.js once no page is a route handler.
const { output } = await build({ root: web, configFile: false, logLevel: "warn", plugins: [tailwind()], build: { write: false, rolldownOptions: { input: `${web}/components/look.css` } } });
writeFileSync(`${web}/public/look.css`, output.find(({ fileName }) => fileName.endsWith(".css")).source);
