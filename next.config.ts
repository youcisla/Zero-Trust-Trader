import type { NextConfig } from "next";

// Security headers (Round 2, S-4). Enforced CSP is deliberately narrow —
// frame-ancestors/base-uri/object-src/form-action only — so it cannot
// break Next.js inline bootstrap or Lightweight Charts canvas. The full
// policy ships as Report-Only first; promote it to enforced once
// production shows no violations (needs a nonce or 'unsafe-inline'
// decision for Next inline scripts). SEC-11 (Sprint 4): Report-Only
// violations are now reported to /api/csp-report (report-uri for
// legacy browsers, report-to + Reporting-Endpoints for the Reporting
// API) instead of only appearing in each visitor's console. The
// endpoint sanitises/bounds before logging — see src/lib/csp-report.ts.
const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  },
  {
    key: "Content-Security-Policy",
    value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'",
  },
  {
    key: "Content-Security-Policy-Report-Only",
    value: [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "worker-src 'self' blob:",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "object-src 'none'",
      "form-action 'self'",
      "report-uri /api/csp-report",
      "report-to csp-endpoint",
    ].join("; "),
  },
  {
    key: "Reporting-Endpoints",
    value: 'csp-endpoint="/api/csp-report"',
  },
];

const nextConfig: NextConfig = {
  agentRules: false,
  experimental: { agentUpgrade: false },
  devIndicators: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
