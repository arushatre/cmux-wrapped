// Pages as plain HTML. React pages need inline scripts, which the security policy forbids.
import "server-only";
import { report } from "./http.ts";

class Html {
  readonly text: string;
  constructor(text: string) { this.text = text; }
}
export type { Html };

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const put = (value: unknown): string => value instanceof Html ? value.text : Array.isArray(value) ? value.map(put).join("")
  : value === undefined || value === null || value === false ? "" : String(value).replace(/[&<>"']/g, (c) => ENTITIES[c]);

/** Escapes every value that wasn't itself made by `html`. Attributes need their quotes. */
export const html = (parts: TemplateStringsArray, ...values: unknown[]) => new Html(String.raw({ raw: parts }, ...values.map(put)));

type Page = { title: string; description?: string; head?: Html; script?: string; body: Html; index?: boolean; status?: number; headers?: Record<string, string> };

/** A whole page. Unless `index` says it is public, search engines and caches leave it alone. */
export function page({ title, description, head, script, body, index, status = 200, headers }: Page): Response {
  const { text } = html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
${description && html`<meta name="description" content="${description}">`}
${!index && html`<meta name="robots" content="noindex">`}
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 16 16%22%3E%3Cpath fill=%22%231A1026%22 d=%22M0 0h16v16H0z%22/%3E%3Cpath fill=%22%23F8B62D%22 d=%22M1 1h7v14H1z%22/%3E%3Cpath fill=%22%23F4A3C7%22 d=%22M9 1h6v7H9z%22/%3E%3Cpath fill=%22%23F2553D%22 d=%22M9 9h6v6H9z%22/%3E%3C/svg%3E">
<link rel="stylesheet" href="/site.css">
${head}
${script && html`<script type="module" src="${script}"></script>`}
</head>
<body>
${script && html`<noscript><p class="bar">This page needs JavaScript.</p></noscript>`}
<main>
${body}
</main>
<footer><span><a href="/">cmux Wrapped</a> is an unofficial community project, not affiliated with cmux.</span><a href="/privacy">Privacy</a><a href="https://github.com/arushatre/cmux-wrapped">Source on GitHub</a><span>MIT licence</span></footer>
</body>
</html>
`;
  return new Response(text, { status, headers: { "Content-Type": "text/html; charset=utf-8", ...(!index && { "Cache-Control": "no-store" }), ...headers } });
}

/** Wraps an uncached page. A cached one must throw instead, because Next.js stores whatever it returns. */
export const pageRoute = (handler: (request: Request) => Promise<Response>) => async (request: Request): Promise<Response> => {
  try {
    return await handler(request);
  } catch (error) {
    const down = report(error);
    return page({ title: "This page can’t be loaded right now", status: down ? 503 : 500, body: html`<section class="row one"><div class="pane mar">
<h1>This page can’t be loaded right now.</h1>
<p>Try again in a few minutes.</p>
</div></section>` });
  }
};
