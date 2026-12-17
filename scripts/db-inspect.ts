/** Read-only: lists what already exists in the database. Prints no data and no credentials. */
import postgres from "postgres";
import { parseDbUrl } from "../src/lib/db/url";

async function main() {
  const url = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const o = parseDbUrl(url);
  const sql = postgres({ ...o, max: 1, onnotice: () => {} });
  console.log(`Host: ${o.host}  Database: ${o.database}\n`);
  const schemas = await sql`select schema_name from information_schema.schemata where schema_name not like 'pg_%' and schema_name not in ('information_schema') order by 1`;
  console.log("Schemas:", schemas.map((r) => r.schema_name).join(", "));
  const tables = await sql`select table_schema, table_name from information_schema.tables where table_schema not in ('pg_catalog','information_schema','auth','storage','realtime','supabase_functions','extensions','graphql','graphql_public','pgsodium','pgsodium_masks','vault','net','supabase_migrations','cron','pgbouncer') order by 1,2`;
  console.log(`\nTables (${tables.length}):`);
  for (const t of tables) console.log(`  ${t.table_schema}.${t.table_name}`);
  const types = await sql`select n.nspname, t.typname from pg_type t join pg_namespace n on n.oid=t.typnamespace where t.typtype='e' and n.nspname not in ('pg_catalog','auth','storage','realtime','pgsodium','vault','net','extensions','graphql') order by 1,2`;
  console.log(`\nEnum types (${types.length}):`);
  for (const t of types) console.log(`  ${t.nspname}.${t.typname}`);
  try {
    const m = await sql`select count(*)::int n, max(created_at) last from drizzle.__drizzle_migrations`;
    console.log(`\nDrizzle migrations already recorded: ${m[0]!.n}`);
  } catch {
    console.log("\nNo drizzle migrations table.");
  }
  await sql.end();
}
main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
