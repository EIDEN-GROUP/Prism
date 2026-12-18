import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { adAccounts, integrationConnections, syncJobs, workspaces } from "@/lib/db/schema";

const health = vi.hoisted(() => vi.fn());
vi.mock("@/lib/composio", async (original) => ({ ...(await original<typeof import("@/lib/composio")>()), adapter: async () => ({ listAdAccounts: health, grantedPermissions: async () => null }) }));
const { runQueuedJobs, runSyncJob } = await import("@/lib/sync/engine");

let ws: string, conn: string, acc: string;
const job = async (v: Partial<typeof syncJobs.$inferInsert> = {}) => (await db.insert(syncJobs).values({ workspaceId: ws, connectionId: conn, kind: "DISCOVER", idempotencyKey: crypto.randomUUID(), ...v }).returning())[0]!;
const get = async (id: string) => (await db.select().from(syncJobs).where(eq(syncJobs.id, id)))[0]!;
const soon = () => Date.now() + 10_000;

beforeAll(async () => {
  ws = (await db.insert(workspaces).values({ name: "Queue", slug: `queue-${Date.now()}` }).returning())[0]!.id;
  conn = (await db.insert(integrationConnections).values({ workspaceId: ws, provider: "META_ADS", status: "ACTIVE", composioUserId: ws, composioConnectedAccountId: "c" }).returning())[0]!.id;
  acc = (await db.insert(adAccounts).values({ workspaceId: ws, connectionId: conn, provider: "META_ADS", externalId: "1", name: "A" }).returning())[0]!.id;
});
beforeEach(async () => {
  await db.delete(syncJobs).where(eq(syncJobs.workspaceId, ws));
  health.mockReset().mockResolvedValue([]);
});
afterAll(() => db.delete(workspaces).where(eq(workspaces.id, ws)));

it("runs a job once when it is picked up twice at the same time", async () => {
  const j = await job();
  const r = await Promise.all([runSyncJob(j.id), runSyncJob(j.id), runSyncJob(j.id)]);
  expect(r.map((x) => x.status).sort()).toEqual(["SKIPPED", "SKIPPED", "SUCCESS"]);
  expect((await get(j.id)).attempts).toBe(1);
});

it("tries a temporarily failing job once per tick, then gives up after five", async () => {
  health.mockRejectedValue(new Error("network"));
  const j = await job();
  await runQueuedJobs(soon());
  expect(await get(j.id)).toMatchObject({ status: "QUEUED", attempts: 1 });
  for (let i = 0; i < 4; i++) await runQueuedJobs(soon());
  expect(await get(j.id)).toMatchObject({ status: "FAILED", attempts: 5 });
});

it("picks up a job whose process was stopped, and leaves a running one alone", async () => {
  const dead = await job({ status: "RUNNING", attempts: 1, startedAt: new Date(Date.now() - 3600_000) });
  const live = await job({ status: "RUNNING", attempts: 1, startedAt: new Date() });
  const hopeless = await job({ status: "RUNNING", attempts: 5, startedAt: new Date(Date.now() - 3600_000) });
  await runQueuedJobs(soon());
  expect((await get(dead.id)).status).toBe("SUCCESS");
  expect((await get(live.id)).status).toBe("RUNNING");
  expect((await get(hopeless.id)).status).toBe("FAILED");
});

it("waits for the job already running on the same ad account, and stops at the deadline", async () => {
  await job({ status: "RUNNING", startedAt: new Date(), adAccountId: acc });
  const same = await job({ adAccountId: acc });
  const other = await job();
  await runQueuedJobs(Date.now() - 1);
  expect((await get(other.id)).status).toBe("QUEUED");
  await runQueuedJobs(soon());
  expect((await get(same.id)).status).toBe("QUEUED");
  expect((await get(other.id)).status).toBe("SUCCESS");
});
