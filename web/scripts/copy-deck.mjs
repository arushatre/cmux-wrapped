// Copies the deck's template and fonts out of the Python package, so there is one deck to maintain. Runs before every build.
// On Vercel, ../src exists only with "Include source files outside of the Root Directory in the Build Step" switched on.
import { copyFileSync, mkdirSync } from "node:fs";
import path from "node:path";

const web = path.resolve(import.meta.dirname, "..");
mkdirSync(`${web}/deck`, { recursive: true });
for (const file of ["template.html", "assets/display.woff2", "assets/text.woff2"])
  copyFileSync(path.resolve(web, "../src/cmux_wrapped", file), `${web}/deck/${path.basename(file)}`);
// The other pages load the fonts as files.
for (const font of ["display.woff2", "text.woff2"]) copyFileSync(`${web}/deck/${font}`, `${web}/public/${font}`);
