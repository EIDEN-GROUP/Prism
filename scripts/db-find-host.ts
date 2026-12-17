/**
 * Tries the possible Supabase addresses for the project in DATABASE_URL and reports which one
 * accepts the login. With --write it updates DATABASE_URL / DIRECT_URL in .env (or .env.local).
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import postgres from "postgres";
import { parseDbUrl } from "../src/lib/db/url";

async function tryConnect(o: ReturnType<typeof parseDbUrl>) {
  const sql = postgres({ ...o, max: 1, connect_timeout: 8, onnotice: () => {} });
  try {
    await sql`select 1`;
    return null;
  } catch (e) {
    return (e as Error).message.slice(0, 120);
  } finally {
    await sql.end({ timeout: 1 }).catch(() => {});
  }
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const o = parseDbUrl(url);
  const ref = /\.([a-z0-9]{20})$/.exec(o.user)?.[1] ?? /^db\.([a-z0-9]{20})\./.exec(o.host)?.[1];
  if (!ref) throw new Error("Couldn't find the Supabase project ref in DATABASE_URL.");
  const role = o.user.split(".")[0]!;
  const region = /aws-\d-([a-z0-9-]+)\.pooler/.exec(o.host)?.[1] ?? "eu-west-3";
  const candidates = [
    { label: "pooler aws-1", host: `aws-1-${region}.pooler.supabase.com`, user: `${role}.${ref}`, port: 6543, direct: 5432 },
    { label: "pooler aws-0", host: `aws-0-${region}.pooler.supabase.com`, user: `${role}.${ref}`, port: 6543, direct: 5432 },
    { label: "direct (IPv6)", host: `db.${ref}.supabase.co`, user: role, port: 5432, direct: 5432 },
  ];
  let winner: (typeof candidates)[number] | null = null;
  for (const c of candidates) {
    const err = await tryConnect({ ...o, host: c.host, user: c.user, port: c.port, ssl: "require" });
    console.log(`${err ? "✗" : "✓"} ${c.label.padEnd(14)} ${c.host}:${c.port}${err ? `  → ${err}` : ""}`);
    if (!err) {
      winner = c;
      break;
    }
  }
  if (!winner) {
    console.log("\nNone worked. If every line says 'password authentication failed', the password is wrong.");
    process.exit(1);
  }
  const enc = encodeURIComponent(o.password);
  const lines = {
    DATABASE_URL: `postgresql://${winner.user}:${enc}@${winner.host}:${winner.port}/${o.database}`,
    DIRECT_URL: `postgresql://${winner.user}:${enc}@${winner.host}:${winner.direct}/${o.database}`,
  };
  if (!process.argv.includes("--write")) {
    console.log("\nRun again with --write to save this address in your env file.");
    return;
  }
  const file = existsSync(".env.local") ? ".env.local" : ".env";
  let text = readFileSync(file, "utf8");
  for (const [k, v] of Object.entries(lines)) {
    const re = new RegExp(`^${k}=.*$`, "m");
    text = re.test(text) ? text.replace(re, `${k}=${v}`) : `${text.trimEnd()}\n${k}=${v}\n`;
  }
  writeFileSync(file, text);
  console.log(`\nSaved DATABASE_URL and DIRECT_URL in ${file}.`);
}
main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
