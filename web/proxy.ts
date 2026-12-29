// Runs before every request, and is the only place that sets a Content Security Policy.
import { type NextRequest, NextResponse } from "next/server";

// Except for files that browsers load with the pages, because on Vercel each run counts as a function call. By name, so that any other address
// still gets its 404 with a policy. Next.js reads this without running it, so it can't be a list. tests/server.test.ts compares it with public/.
export const config = { matcher: "/((?!_next/static/|(?:OFL\\.txt|account\\.js|board\\.js|claim\\.js|display\\.woff2|geist-mono\\.woff2|geist\\.woff2|icon\\.svg|join\\.js|landing\\.js|look\\.css|site\\.css|site\\.js|text\\.woff2)$).*)" };

/** The pages that are a page.tsx. Next.js puts inline scripts in those, so each visit gets a nonce, which Next.js reads from the request's own policy. */
const PAGES = new Set(["/privacy"]);

/** No inline scripts or styles, except scripts that carry this visit's nonce. */
const strict = (nonce = "") => [
  "default-src 'self'", `script-src 'self'${nonce}`, "style-src 'self'", "font-src 'self'", "connect-src 'self'",
  "img-src 'self' data: https://avatars.githubusercontent.com",
  "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
].join("; ");

const answer = (reply: NextResponse, policy: string) => { reply.headers.set("Content-Security-Policy", policy); return reply; };

export default (request: NextRequest) => {
  // The guard reads an address as a server might, with %73 as "s". The policies don't, so an odd spelling gets the strict one.
  const { pathname } = request.nextUrl, decoded = pathname.replace(/%[0-7][\da-f]/gi, (code) => decodeURIComponent(code));
  // Next.js stores a share page and its image by address and ignores the method, so an OPTIONS or POST that arrives
  // when nothing is stored, or after the hour, would leave its empty reply as the page. A page.tsx would answer a POST as if it were a visit.
  if ((/^\/s(\/|$)/.test(decoded) || PAGES.has(decoded)) && !["GET", "HEAD"].includes(request.method))
    return answer(new NextResponse(null, { status: 405, headers: { Allow: "GET, HEAD" } }), strict());
  // The deck's hashes, which next.config.ts works out when the site is built.
  if (/^\/s\/[^/]+$/.test(pathname)) return answer(NextResponse.next(), process.env.SHARE_CSP!);
  if (pathname === "/demo") return answer(NextResponse.next(), process.env.DEMO_CSP!);
  if (!PAGES.has(pathname)) return answer(NextResponse.next(), strict());
  const policy = strict(` 'nonce-${Buffer.from(crypto.randomUUID()).toString("base64")}'`), headers = new Headers(request.headers);
  headers.set("Content-Security-Policy", policy);
  return answer(NextResponse.next({ request: { headers } }), policy);
};
