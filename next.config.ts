import type { NextConfig } from "next";

// The Content-Security-Policy is per request: see src/proxy.ts.
const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

// The public host (e.g. your-mac.tailnet.ts.net via Tailscale Funnel, or your real domain).
const appHost = (() => {
  try {
    return new URL(process.env.APP_URL ?? "http://localhost:3000").host;
  } catch {
    return "localhost:3000";
  }
})();

const config: NextConfig = {
  output: "standalone",
  // Server actions verify the request Origin; allow the public host the app is served on.
  experimental: { serverActions: { allowedOrigins: [appHost, "localhost:3000"] } },
  // Allows `next dev` to be opened through the tunnel too.
  allowedDevOrigins: [appHost.split(":")[0]!],
  poweredByHeader: false,
  serverExternalPackages: ["bullmq", "ioredis", "@composio/core", "postgres"],
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};
export default config;
