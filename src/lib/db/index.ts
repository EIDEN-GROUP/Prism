import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";
import { parseDbUrl } from "./url";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");

declare global {
  var __pg: ReturnType<typeof postgres> | undefined;
}

/**
 * Use Supabase's session pooler (port 5432): it allows prepared statements, which halve the round
 * trips per query. The transaction pooler (6543) doesn't, so they stay off there.
 * The session pooler accepts about 15 connections in total, shared by web, worker and scripts.
 */
function connect() {
  const options = parseDbUrl(url!);
  const prepare = options.port !== 6543;
  const sql = postgres({
    ...options,
    prepare,
    // Vercel runs several copies of the app, and together they must stay under that limit.
    max: Number(process.env.DATABASE_POOL_SIZE ?? (process.env.VERCEL ? 3 : 8)),
    // Reconnecting costs about half a second, so keep connections through short pauses.
    idle_timeout: process.env.VERCEL ? 30 : 300,
    connect_timeout: 15,
  });
  if (prepare) {
    // Drizzle turns prepared statements off for every query it sends; turn them back on.
    const unsafe = sql.unsafe;
    sql.unsafe = ((query, params, o) => unsafe(query, params, { ...o, prepare: true })) as typeof unsafe;
  }
  return sql;
}
const client = globalThis.__pg ?? connect();
if (process.env.NODE_ENV !== "production") globalThis.__pg = client;

export const db = drizzle(client, { schema });
export type DB = typeof db;
export { schema };
