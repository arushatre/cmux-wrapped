import type { NextConfig } from "next";
import { DEMO_CSP, SHARE_CSP } from "./lib/deck.ts";

const headers = (values: Record<string, string>) => Object.entries(values).map(([key, value]) => ({ key, value }));

export default {
  poweredByHeader: false,
  // For proxy.ts, which sets every policy. Written into it at build time, so that it needn't read the deck.
  env: { SHARE_CSP, DEMO_CSP },
  headers: async () => [
    { source: "/:path*", headers: headers({
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    }) },
    // The only page that may be framed, and only by this site: the landing page shows it. The last rule for a header wins.
    { source: "/demo", headers: headers({ "X-Frame-Options": "SAMEORIGIN" }) },
    ...["/s/:path*", "/claim", "/join", "/boards/:path*", "/account", "/api/:path*", "/auth/:path*"].map((source) => (
      { source, headers: headers({ "X-Robots-Tag": "noindex" }) })),
  ],
  // Pages are stored by address, so every badly formed id shares one. "-" is badly formed too, and gets the 404 page.
  rewrites: async () => [{ source: "/s/:id((?![\\w-]{12}(?:/|$))[^/]+)/:rest*", destination: "/s/-/:rest*" }],
} satisfies NextConfig;
