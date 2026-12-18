import { NextResponse, type NextRequest } from "next/server";

const PUBLIC = ["/login", "/setup", "/api/webhooks", "/api/integrations/callback", "/api/health", "/api/cron", "/api/leads/inbound"];
const isPublic = (path: string) => path === "/" || PUBLIC.some((p) => path === p || path.startsWith(p + "/"));

/** Scripts run only with this request's nonce, so an injected <script> does nothing. */
function policy(nonce: string) {
  const dev = process.env.NODE_ENV === "development";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'", // style attributes: chart sizes and animations
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "base-uri 'none'",
  ].join("; ");
}

/** Cheap gate: no cookie → login. Real session validation happens server-side on every request. */
export function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const signedIn = req.cookies.has("ea_session");
  if (!signedIn && !isPublic(pathname)) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = pathname === "/overview" ? "" : `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }
  if (signedIn && pathname === "/") return NextResponse.redirect(new URL("/overview", req.url));

  const csp = policy(btoa(crypto.randomUUID()));
  // Next.js reads the nonce from the request header and adds it to its own scripts.
  const headers = new Headers(req.headers);
  headers.set("content-security-policy", csp);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set("content-security-policy", csp);
  return res;
}

export const config = { matcher: ["/((?!_next/|.*\\.(?:svg|png|jpg|ico|webp|woff2?|txt|xml|webmanifest)$).*)"] };
