// Copies the deck's template and fonts out of the Python package, and the sample deck and its picture out of docs/, so there is one of each to maintain. Runs before every build.
// On Vercel, ../src and ../docs exist only with "Include source files outside of the Root Directory in the Build Step" switched on.
import { copyFileSync, mkdirSync } from "node:fs";
import path from "node:path";

const web = path.resolve(import.meta.dirname, "..");
mkdirSync(`${web}/deck`, { recursive: true });
for (const file of ["template.html", "assets/display.woff2", "assets/text.woff2"])
  copyFileSync(path.resolve(web, "../src/cmux_wrapped", file), `${web}/deck/${path.basename(file)}`);
// The other pages load the fonts as files.
for (const font of ["display.woff2", "text.woff2"]) copyFileSync(`${web}/deck/${font}`, `${web}/public/${font}`);
copyFileSync(`${web}/../src/cmux_wrapped/assets/OFL.txt`, `${web}/public/OFL.txt`); // The fonts' licence goes wherever they do.
copyFileSync(`${web}/../docs/demo.html`, `${web}/deck/demo.html`);
copyFileSync(`${web}/../docs/sample.png`, `${web}/public/sample.png`);
