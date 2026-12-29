import { DECK, MISSING, PERSONALITIES } from "../../../lib/deck.ts";
import { siteUrl } from "../../../lib/http.ts";
import { readShare } from "../../../lib/share.ts";

// Built on the first visit, then kept. An error is thrown, never returned: Next.js would store it over the last good page.
export const dynamic = "force-static";
export const revalidate = 3600;
export const generateStaticParams = () => [];

const html = (body: string, status = 200) => new Response(body, { status, headers: { "Content-Type": "text/html; charset=utf-8" } });

const head = (id: string, personality: string) => {
  const title = `${PERSONALITIES.get(personality) ?? "Somebody"}: a cmux Wrapped`, description = "Somebody’s recap of their time in cmux, counted on their own Mac. Unofficial.";
  return `<title>${title}</title>
<meta name="description" content="${description}">
<meta property="og:type" content="website">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${siteUrl(`/s/${id}`)}">
<meta property="og:image" content="${siteUrl(`/s/${id}/opengraph-image`)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">`;
};

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params, upload = await readShare(id);
  if (!upload) return html(MISSING, 404);
  // Only the deck: the week's totals aren't shown, so they stay out of the page's source.
  // The same rule as deck.py: with "<" escaped, nothing in the data can close the script element.
  const data = JSON.stringify({ deck: upload.deck }).replaceAll("<", "\\u003c");
  // Functions, because "$&" in a plain replacement means something.
  return html(DECK.replace("<title>cmux Wrapped</title>", () => head(id, upload.deck.personality)).replace("__STATS__", () => data));
}
