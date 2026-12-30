// The share page's and the sample deck's fixed text, and the hashes that let them run. next.config.ts reads this too, so it can't be "server-only".
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { PERSONALITIES as NAMES } from "../deck/data.ts";

export { COMMAND } from "../deck/data.ts";
export const PERSONALITIES = new Map(Object.entries(NAMES).map(([key, [name]]) => [key, name]));
/** What a shared deck is called. Without a personality, nothing claims one. */
export const called = (personality = "") => {
  const name = PERSONALITIES.get(personality);
  return name ? { title: `${name}: a cmux Wrapped`, lead: "The cmux personality:", name } : { title: "Somebody’s cmux Wrapped", lead: "Somebody’s", name: "cmux Wrapped" };
};

/** Without the deck's own security rules: a header replaces them. */
const bare = (page: string) => page.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\n/, "");

/** The deck as the Python package ships it, still waiting for its head tags and upload. */
export const DECK = bare(readFileSync(path.join(process.cwd(), "made/deck.html"), "utf8"));

/** The sample deck as a public page. */
export const DEMO = bare(readFileSync(path.join(process.cwd(), "made/demo.html"), "utf8")).replace('<meta name="robots" content="noindex">\n', "").replace("<title>cmux Wrapped</title>",
  `<title>Sample deck: cmux Wrapped</title>
<meta name="description" content="What a cmux Wrapped deck looks like, with made-up data about nobody. Unofficial.">`);

/** The site's stylesheet with its fonts inside, for the error pages under /s/. Shared with pages/_document.tsx, so one hash allows both. */
export const STYLE = readFileSync(path.join(process.cwd(), "made/alone.css"), "utf8");

const hash = (text: string) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;
const inline = (page: string, tag: string) => new RegExp(`<${tag}>([^]*?)</${tag}>`).exec(page)![1];

/** Allows only this deck's script and style, `more` styles, and framing by `framers`. */
const policy = (page: string, framers: string, ...more: string[]) => [
  "default-src 'none'", `script-src ${hash(inline(page, "script"))}`, `style-src ${[inline(page, "style"), ...more].map(hash).join(" ")}`,
  "font-src data:", "img-src data: blob:", "object-src 'none'", "base-uri 'none'", "form-action 'none'", `frame-ancestors ${framers}`,
].join("; ");
export const SHARE_CSP = policy(DECK, "'none'", STYLE);
export const DEMO_CSP = policy(DEMO, "'self'");
