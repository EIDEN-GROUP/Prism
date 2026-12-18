import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { env } from "@/lib/env";
import { isWorkerAlive } from "@/lib/sync/bull";
import { retentionSweep, runQueuedJobs, schedulerTick } from "@/lib/sync/engine";
import { dispatch } from "@/lib/sync/enqueue";
import { markScheduler } from "@/lib/sync/status";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Stands in for the worker on hosts that can't run one, such as Vercel. Supabase Cron calls it every
 * two minutes with `Authorization: Bearer $CRON_SECRET` (see scripts/cron-install.ts).
 */
export async function GET(req: Request) {
  const secret = env().CRON_SECRET;
  const got = (req.headers.get("authorization") ?? "").replace(/^Bearer /, "");
  if (!secret || got.length !== secret.length || !timingSafeEqual(Buffer.from(got), Buffer.from(secret))) {
    return new Response("Unauthorized", { status: 401 });
  }
  await markScheduler();
  const ids = await schedulerTick();
  const worker = await isWorkerAlive();
  if (worker) await dispatch(ids);
  // Answer first, then work. Stops taking jobs early enough for the last one to finish.
  else after(() => runQueuedJobs(Date.now() + 180_000));
  const url = new URL(req.url);
  const erased = url.searchParams.get("retention") === "1" ? await retentionSweep() : 0;
  return Response.json({ planned: ids.length, mode: worker ? "queued" : "inline", erased });
}
