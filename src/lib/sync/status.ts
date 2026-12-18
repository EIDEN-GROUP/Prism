import { and, eq, gt } from "drizzle-orm";
import { db } from "@/lib/db";
import { rateLimits } from "@/lib/db/schema";
import { isWorkerAlive } from "./bull";

// Kept in rate_limits because that table already is "a key that expires".
const KEY = "scheduler:alive";

export async function markScheduler() {
  const resetAt = new Date(Date.now() + 10 * 60_000);
  await db.insert(rateLimits).values({ key: KEY, resetAt }).onConflictDoUpdate({ target: rateLimits.key, set: { resetAt } });
}

/** Something is running syncs: the worker, or a schedule that called /api/cron/tick recently. */
export async function isSyncAlive() {
  if (await isWorkerAlive()) return true;
  const [row] = await db.select({ key: rateLimits.key }).from(rateLimits).where(and(eq(rateLimits.key, KEY), gt(rateLimits.resetAt, new Date())));
  return Boolean(row);
}
