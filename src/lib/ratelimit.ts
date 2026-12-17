import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";

/** Fixed-window limiter stored in Postgres so it works across instances. Returns true if allowed. */
export async function rateLimit(key: string, limit: number, windowSec: number) {
  const rows = await db.execute<{ count: number }>(sql`
    insert into rate_limits (key, count, reset_at)
    values (${key}, 1, now() + make_interval(secs => ${windowSec}))
    on conflict (key) do update set
      count = case when rate_limits.reset_at < now() then 1 else rate_limits.count + 1 end,
      reset_at = case when rate_limits.reset_at < now() then now() + make_interval(secs => ${windowSec}) else rate_limits.reset_at end
    returning count`);
  return Number(rows[0]?.count ?? 0) <= limit;
}
