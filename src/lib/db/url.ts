/**
 * Parses a Postgres connection string tolerantly. Passwords copied from dashboards often contain
 * characters like ? # @ / that break standard URL parsing; we split on the LAST "@" and pass
 * the parts as separate options so no encoding is needed.
 */
export type DbOptions = { host: string; port: number; user: string; password: string; database: string; ssl: "require" | undefined };

export function parseDbUrl(url: string): DbOptions {
  const m = /^postgres(?:ql)?:\/\/([^:@/]+)(?::(.*))?@([^@/?#:]+)(?::(\d+))?\/([^?#]*)(?:\?.*)?$/s.exec(url.trim());
  if (!m) throw new Error("DATABASE_URL is not a valid postgres:// connection string (expected postgresql://user:password@host:port/database).");
  const [, user, rawPassword = "", host, port = "5432", database] = m;
  const decode = (s: string) => {
    try {
      return /%[0-9a-f]{2}/i.test(s) ? decodeURIComponent(s) : s;
    } catch {
      return s;
    }
  };
  return {
    host: host!,
    port: Number(port),
    user: decode(user!),
    password: decode(rawPassword),
    database: decode(database || "postgres"),
    ssl: /supabase\.(co|com)$/.test(host!) || /pooler\.supabase/.test(host!) ? "require" : undefined,
  };
}

/**
 * Vercel runs many copies of the app, and paused copies keep their connections. Supabase's session
 * pooler (5432) runs out at 15, so use its transaction pooler (6543) there, which shares them.
 */
export function forServerless(o: DbOptions): DbOptions {
  return o.port === 5432 && o.host.endsWith(".pooler.supabase.com") ? { ...o, port: 6543 } : o;
}
