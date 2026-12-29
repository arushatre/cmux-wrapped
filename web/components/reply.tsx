// React pages for route handlers. A page.tsx can't answer 503, and its 404 is blank without JavaScript, so the pages that need either are made here.
import "server-only";
import type { ReactNode } from "react";
import { report } from "../lib/http.ts";
import { STYLE } from "../lib/deck.ts";
import { Frame, Notice, Unavailable } from "./ui.tsx";

type Page = { title: string; description?: string; status?: number; index?: boolean; script?: boolean; alone?: boolean; children: ReactNode };

/** A whole page as a reply. Kept out of search engines and caches, unless `index` says it is public. `script` is for pages with buttons. `alone` is for under /s/: it loads nothing, and Next.js may store it.
 *  Only parts without "use client" can be drawn here. React waits for all of them, so a failure is thrown and never half a page. */
export async function reply({ title, description, status = 200, index, script, alone, children }: Page): Promise<Response> {
  const { prerender } = await import("react-dom/static"); // Next.js refuses the plain import.
  const { prelude } = await prerender(
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title}</title>
        {description && <meta name="description" content={description} />}
        {!index && <meta name="robots" content="noindex" />}
        {alone ? <style dangerouslySetInnerHTML={{ __html: STYLE }} /> : <><link rel="icon" href="/icon.svg" /><link rel="stylesheet" href="/look.css" /></>}
        {script && <script type="module" src="/page.js" />}
      </head>
      <body><Frame>
        {script && <noscript><p className="rounded-xl border border-line px-5 py-3">This page needs JavaScript.</p></noscript>}
        {children}
      </Frame></body>
    </html>);
  return new Response(prelude, { status, headers: { "Content-Type": "text/html; charset=utf-8", ...(!alone && { "Cache-Control": index ? "private, no-cache" : "no-store" }) } });
}

/** Wraps an uncached page. A cached one must throw instead, because Next.js stores whatever it returns. */
export const pageRoute = (handler: (request: Request) => Promise<Response>) => async (request: Request): Promise<Response> => {
  try {
    return await handler(request);
  } catch (error) {
    const down = report(error);
    return reply({ title: "This page can’t be loaded right now", status: down ? 503 : 500, children: <Unavailable /> });
  }
};

/** What every leaderboard page shows while they are off. */
export const closedPage = () => reply({ title: "Leaderboards aren’t open", status: 404, children: <Notice heading="The boards aren’t open.">
  <p>Your link works without them, so there is nothing you need to do.</p>
  <p><a href="/account">Your account</a></p>
</Notice> });
