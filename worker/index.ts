/**
 * Background worker: processes sync jobs from BullMQ, runs the scheduler every minute and the
 * nightly retention sweep. Start with `npm run worker` (separate process from the web app).
 */
import { Worker, Queue } from "bullmq";
import { eq } from "drizzle-orm";
import { db } from "../src/lib/db";
import { syncJobs } from "../src/lib/db/schema";
import { HEARTBEAT_KEY, QUEUE_NAME, jobOptions, redis, type SyncPayload } from "../src/lib/sync/bull";
import { retentionSweep, runSyncJob, schedulerTick } from "../src/lib/sync/engine";

const r = redis();
if (!r) {
  console.error("REDIS_URL is required for the worker");
  process.exit(1);
}
async function waitForRedis() {
  try {
    await Promise.race([r!.ping(), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 4000))]);
  } catch {
    console.error(
      `\nRedis isn't reachable at ${process.env.REDIS_URL}.\n` +
        "The worker needs Redis for its job queue. On a Mac:\n" +
        "  brew install redis && brew services start redis\n" +
        "Then run `npm run worker` again. (The web app still works without it: syncs run inline.)\n",
    );
    process.exit(1);
  }
}

const queue = new Queue<SyncPayload>(QUEUE_NAME, { connection: r });
const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a);

async function withAccountLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const lockKey = `eiden:lock:${key}`;
  const token = crypto.randomUUID();
  const deadline = Date.now() + 15 * 60_000;
  while (!(await r!.set(lockKey, token, "PX", 20 * 60_000, "NX"))) {
    if (Date.now() > deadline) throw new Error(`lock timeout for ${key}`);
    await new Promise((res) => setTimeout(res, 1500));
  }
  try {
    return await fn();
  } finally {
    const cur = await r!.get(lockKey);
    if (cur === token) await r!.del(lockKey);
  }
}

const worker = new Worker<SyncPayload>(
  QUEUE_NAME,
  async (job) => {
    const [row] = await db.select().from(syncJobs).where(eq(syncJobs.id, job.data.jobId));
    if (!row) return { skipped: true };
    const res = await withAccountLock(row.adAccountId ?? row.connectionId ?? row.id, () => runSyncJob(row.id));
    log(`job ${row.kind} ${row.id.slice(0, 8)} → ${res.status} rows=${res.rows}${res.error ? ` err=${res.error.slice(0, 120)}` : ""}`);
    if (res.retry) throw new Error(res.error ?? "retryable failure"); // BullMQ backoff + retry
    return res;
  },
  { connection: r, concurrency: Number(process.env.WORKER_CONCURRENCY ?? 4) },
);

// Connection errors are reported once by the Redis client; don't repeat them per component.
worker.on("error", () => {});
queue.on("error", () => {});
worker.on("failed", (job, err) => log(`job ${job?.id} attempt ${job?.attemptsMade} failed: ${err.message.slice(0, 200)}`));

async function tick() {
  try {
    const ids = await schedulerTick();
    for (const id of ids) await queue.add("sync", { jobId: id }, { ...jobOptions, jobId: id });
    if (ids.length) log(`scheduler planned ${ids.length} jobs`);
    // Requeue jobs left QUEUED (e.g. created while the worker was down).
    const stale = await db.select({ id: syncJobs.id }).from(syncJobs).where(eq(syncJobs.status, "QUEUED")).limit(200);
    for (const s of stale) await queue.add("sync", { jobId: s.id }, { ...jobOptions, jobId: s.id });
  } catch (e) {
    log("scheduler error", e);
  }
}

async function nightly() {
  const day = new Date().toISOString().slice(0, 10);
  if (await r!.set(`eiden:retention:${day}`, "1", "EX", 90000, "NX")) {
    const n = await retentionSweep();
    log(`retention sweep erased ${n} leads`);
  }
}

async function start() {
  await waitForRedis();
  // Fail fast with a clear message if the database isn't reachable either.
  try {
    await db.select({ id: syncJobs.id }).from(syncJobs).limit(1);
  } catch (e) {
    const c = (e as { cause?: { code?: string; message?: string } }).cause;
    console.error(`\nThe worker can't reach the database (${c?.code ?? ""} ${c?.message ?? (e as Error).message}). Check DATABASE_URL in .env.\n`);
    process.exit(1);
  }
  setInterval(() => r!.set(HEARTBEAT_KEY, String(Date.now()), "EX", 90).catch(() => {}), 30_000);
  await r!.set(HEARTBEAT_KEY, String(Date.now()), "EX", 90);
  setInterval(tick, 60_000);
  setInterval(nightly, 60 * 60_000);
  await tick();
  await nightly();
  log("worker started: Redis and database connected");
}
start();

async function shutdown() {
  log("shutting down");
  await worker.close();
  await queue.close();
  process.exit(0);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
