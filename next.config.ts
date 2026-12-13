import type { NextConfig } from "next";

// Every response (design 7 §3). The page CSP is set per request in src/proxy.ts; route handlers
// answer JSON or redirects only, so they get a CSP that allows nothing.
const BASELINE = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];
const API_CSP = [{ key: "Content-Security-Policy", value: "default-src 'none'; frame-ancestors 'none'" }];

// Guest routes (design 1 §4, §8; E21, E27): never indexed, cached or sent as a referrer.
const GUEST_HEADERS = [
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "X-Robots-Tag", value: "noindex" },
  { key: "Cache-Control", value: "no-store" },
];

// A Published page at /p/<name> (T3.1pc, Q155): no referrer and never cached like the guest routes, but indexable, so
// no X-Robots-Tag; Token-only and Private pages are only ever shown under /g, which stays noindex.
const VISITOR_HEADERS = GUEST_HEADERS.filter((h) => h.key !== "X-Robots-Tag");

const config: NextConfig = {
  poweredByHeader: false,
  // T5.4: "1" only in a Vercel preview build (VERCEL_ENV, set at build time), for the phone readout (three/stats.ts);
  // inlined, so production builds carry "" and never show it.
  env: { VEGENUS_PREVIEW: process.env.VERCEL_ENV === "preview" ? "1" : "" },
  // Later entries win for the same header, so the guest Referrer-Policy overrides the baseline.
  async headers() {
    return [
      { source: "/:path*", headers: BASELINE },
      { source: "/api/:path*", headers: API_CSP },
      // The Member pages (T3.6b) and the mail landings (T3.7) too: a link's secret sits in their fragment.
      ...["/g", "/g/:path*", "/api/guest/:path*", "/signin", "/signin/:path*", "/join/:path*", "/subscribe/:path*", "/unsubscribe"].map((source) => ({ source, headers: GUEST_HEADERS })),
      { source: "/p/:path*", headers: VISITOR_HEADERS },
    ];
  },
};

export default config;
