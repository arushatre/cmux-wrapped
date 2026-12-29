// Copies the sample deck and its picture out of docs/, and the old deck's fonts to where pages load them. Runs before every build.
// On Vercel, ../docs exists only with "Include source files outside of the Root Directory in the Build Step" switched on.
import { copyFileSync } from "node:fs";
import path from "node:path";

const web = path.resolve(import.meta.dirname, "..");
// The other pages load the fonts as files.
for (const font of ["display.woff2", "text.woff2"]) copyFileSync(`${web}/old/${font}`, `${web}/public/${font}`);
copyFileSync(`${web}/old/OFL.txt`, `${web}/public/OFL.txt`); // The fonts' licence goes wherever they do.
copyFileSync(`${web}/../docs/demo.html`, `${web}/old/demo.html`);
copyFileSync(`${web}/../docs/sample.png`, `${web}/public/sample.png`);
