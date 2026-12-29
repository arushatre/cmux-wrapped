// The share page's and the sample deck's fixed text, and the hashes that let them run. next.config.ts reads this too, so it can't be "server-only".
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

const template = readFileSync(path.join(process.cwd(), "deck/template.html"), "utf8");
const display = readFileSync(path.join(process.cwd(), "deck/display.woff2"), "base64");
const text = readFileSync(path.join(process.cwd(), "deck/text.woff2"), "base64");
const demo = readFileSync(path.join(process.cwd(), "deck/demo.html"), "utf8");
/** Without the deck's own security rules: a header replaces them. */
const bare = (page: string) => page.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\n/, "");

/** The deck, still waiting for its head tags and upload. */
export const DECK = bare(template).replace("__DISPLAY_FONT__", display).replace("__TEXT_FONT__", text);

/** The sample deck as a public page. */
export const DEMO = bare(demo).replace('<meta name="robots" content="noindex">\n', "").replace("<title>cmux Wrapped</title>",
  `<title>Sample deck: cmux Wrapped</title>
<meta name="description" content="What a cmux Wrapped deck looks like, with made-up data about nobody. Unofficial.">`);

/** Read from the template, so that neither can differ from the deck. */
export const COMMAND = /const COMMAND = "(.+)";/.exec(template)![1];
export const PERSONALITIES = new Map([...template.matchAll(/^ +"([a-z-]+)": \["(The [^"]+)", "/gm)].map(([, key, name]) => [key, name]));

/** Shared with pages/_document.tsx, so one hash allows both. */
export const STYLE = `
body { margin: 0; min-height: 100vh; display: flex; padding: 6px; box-sizing: border-box; background: #1A1026; color: #1A1026; font: 18px/1.5 system-ui, sans-serif; }
#__next { display: contents; }
main { flex: 1; min-width: 0; display: flex; flex-direction: column; justify-content: center; padding: clamp(24px, 3.4vw, 52px); background: #F8B62D; }
h1 { margin: 0; font-size: clamp(32px, 4.3vw, 64px); line-height: 1.05; letter-spacing: -.02em; text-wrap: balance; }
p { margin: 24px 0 0; }
code { display: block; font-size: 16px; overflow-wrap: anywhere; }
a { color: inherit; text-underline-offset: 3px; }
a:focus-visible { outline: 3px solid; outline-offset: 3px; }
`;

export const MISSING = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>No cmux Wrapped here</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<h1>There is no cmux Wrapped at this address.</h1>
<p>Make your own: <code>${COMMAND}</code></p>
<p><a href="/">What is cmux Wrapped?</a></p>
</main>
</body>
</html>
`;

const hashes = (page: string, pattern: RegExp) => [...page.matchAll(pattern)]
  .map(([, inline]) => `'sha256-${createHash("sha256").update(inline).digest("base64")}'`).join(" ");

/** Allows only what is written in this page, and framing by `framers`. */
const policy = (page: string, framers: string) => [
  "default-src 'none'", `script-src ${hashes(page, /<script>([^]*?)<\/script>/g)}`,
  // 'unsafe-hashes' lets the hashes cover style attributes too. The deck has one, on the note shown without JavaScript.
  `style-src 'unsafe-hashes' ${hashes(page, /<style>([^]*?)<\/style>/g)} ${hashes(page, / style="([^"]*)"/g)}`,
  "font-src data:", "img-src data: blob:", "object-src 'none'", "base-uri 'none'", "form-action 'none'", `frame-ancestors ${framers}`,
].join("; ");
export const SHARE_CSP = policy(DECK + MISSING, "'none'");
export const DEMO_CSP = policy(DEMO, "'self'");
