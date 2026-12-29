import type { NextConfig } from "next";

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
    ...["/s/:path*", "/claim", "/join", "/boards/:path*", "/account", "/api/:path*", "/auth/:path*"].map((source) => (
      { source, headers: headers({ "X-Robots-Tag": "noindex" }) })),
  ],
} satisfies NextConfig;
