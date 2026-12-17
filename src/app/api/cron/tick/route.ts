import { timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";
import { retentionSweep, schedulerTick } from "@/lib/sync/engine";
import { dispatch } from "@/lib/sync/enqueue";

export const dynamic = "force-dynamic";

/**
 * Fallback scheduler for deployments without the worker (e.g. a platform cron hitting this every
 * few minutes with `Authorization: Bearer $CRON_SECRET`).
 */
export async function GET(req: Request) {
  const secret = env().CRON_SECRET;
  const got = (req.headers.get("authorization") ?? "").replace(/^Bearer /, "");
  if (!secret || got.length !== secret.length || !timingSafeEqual(Buffer.from(got), Buffer.from(secret))) {
    return new Response("Unauthorized", { status: 401 });
  }
  const ids = await schedulerTick();
  const mode = await dispatch(ids);
  const url = new URL(req.url);
  const erased = url.searchParams.get("retention") === "1" ? await retentionSweep() : 0;
  return Response.json({ planned: ids.length, mode, erased });
}
