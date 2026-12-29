// The share page's fixed text, and the hashes that let it run. next.config.ts reads this too, so it can't be "server-only".
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

const template = readFileSync(path.join(process.cwd(), "deck/template.html"), "utf8");
const display = readFileSync(path.join(process.cwd(), "deck/display.woff2"), "base64");
const text = readFileSync(path.join(process.cwd(), "deck/text.woff2"), "base64");

/** The deck, still waiting for its head tags and upload. Its own security rules go: a header replaces them. */
export const DECK = template.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\n/, "")
  .replace("__DISPLAY_FONT__", display).replace("__TEXT_FONT__", text);

/** Read from the template, so that neither can differ from the deck. */
export const COMMAND = /const COMMAND = "(.+)";/.exec(template)![1];
export const PERSONALITIES = new Map([...template.matchAll(/^ +"([a-z-]+)": \["(The [^"]+)", "/gm)].map(([, key, name]) => [key, name]));

/** Shared with pages/_document.tsx, so one hash allows both. */
export const STYLE = `
body { margin: 0; min-height: 100vh; display: grid; place-content: center; padding: 24px; box-sizing: border-box; background: #1A1026; color: #F1EDFA; font: 18px/1.5 system-ui, sans-serif; }
code { display: block; font-size: 16px; overflow-wrap: anywhere; }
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
</main>
</body>
</html>
`;

const hashes = (pattern: RegExp) => [...(DECK + MISSING).matchAll(pattern)]
  .map(([, inline]) => `'sha256-${createHash("sha256").update(inline).digest("base64")}'`).join(" ");

export const SHARE_CSP = [
  "default-src 'none'", `script-src ${hashes(/<script>([^]*?)<\/script>/g)}`,
  // 'unsafe-hashes' lets the hashes cover style attributes too. The deck has one, on the note shown without JavaScript.
  `style-src 'unsafe-hashes' ${hashes(/<style>([^]*?)<\/style>/g)} ${hashes(/ style="([^"]*)"/g)}`,
  "font-src data:", "img-src data: blob:", "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join("; ");
