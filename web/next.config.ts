import type { NextConfig } from "next";
import { DEMO_CSP, SHARE_CSP } from "./lib/deck.ts";

// No inline scripts or styles. A page that needs one adds its own exception, for itself only.
const csp = [
  "default-src 'self'", "script-src 'self'", "style-src 'self'", "font-src 'self'", "connect-src 'self'",
  "img-src 'self' data: https://avatars.githubusercontent.com",
  "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
].join("; ");

const headers = (values: Record<string, string>) => Object.entries(values).map(([key, value]) => ({ key, value }));

export default {
  poweredByHeader: false,
  headers: async () => [
    { source: "/:path*", headers: headers({
      "Content-Security-Policy": csp,
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    }) },
    // The last rule for a header wins, so a share page gets this one and never both.
    { source: "/s/:id", headers: headers({ "Content-Security-Policy": SHARE_CSP }) },
    // The only page that may be framed, and only by this site: the landing page shows it.
    { source: "/demo", headers: headers({ "Content-Security-Policy": DEMO_CSP, "X-Frame-Options": "SAMEORIGIN" }) },
    ...["/s/:path*", "/claim", "/join", "/boards/:path*", "/account", "/api/:path*", "/auth/:path*"].map((source) => (
      { source, headers: headers({ "X-Robots-Tag": "noindex" }) })),
  ],
  // Pages are stored by address, so every badly formed id shares one. "-" is badly formed too, and gets the 404 page.
  rewrites: async () => [{ source: "/s/:id((?![\\w-]{12}(?:/|$))[^/]+)/:rest*", destination: "/s/-/:rest*" }],
} satisfies NextConfig;
