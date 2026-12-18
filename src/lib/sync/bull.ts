import { Queue } from "bullmq";
import IORedis from "ioredis";

export const QUEUE_NAME = "eiden-sync";
export const HEARTBEAT_KEY = "eiden:worker:heartbeat";

export type SyncPayload = { jobId: string };

let conn: IORedis | null = null;
let queue: Queue<SyncPayload> | null = null;

export function redis() {
  const url = process.env.REDIS_URL;
  if (!url) return null;
  if (!conn) {
    conn = new IORedis(url, {
      maxRetriesPerRequest: null,
      // Back off up to 30s between reconnects instead of hammering a missing server.
      retryStrategy: (times) => Math.min(times * 1000, 30_000),
    });
    let warned = false;
    conn.on("error", (e: NodeJS.ErrnoException) => {
      // Log once per outage; isWorkerAlive() reports false meanwhile and syncs run inline.
      if (!warned) {
        warned = true;
        console.warn(`[redis] unavailable at ${url} (${e.code ?? e.message}). Syncs will run inside the web server.`);
      }
    });
    conn.on("ready", () => {
      warned = false;
    });
  }
  return conn;
}

export function syncQueue() {
  const r = redis();
  if (!r) return null;
  if (!queue) queue = new Queue<SyncPayload>(QUEUE_NAME, { connection: r });
  return queue;
}

export async function isWorkerAlive() {
  const r = redis();
  if (!r) return false;
  try {
    return Boolean(await Promise.race([r.get(HEARTBEAT_KEY), new Promise((res) => setTimeout(() => res(null), 800))]));
  } catch {
    return false;
  }
}

export const jobOptions = {
  attempts: 5,
  backoff: { type: "exponential" as const, delay: 15_000 },
  // The history lives in sync_jobs. A finished entry left here would block re-adding the same job.
  removeOnComplete: true,
  removeOnFail: true,
};
