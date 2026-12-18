import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { adAccounts, campaignMetricDaily, campaigns, integrationConnections, leadForms, leads, memberships, notifications, syncJobs, users, workspaces } from "@/lib/db/schema";
import { ProviderError } from "@/lib/composio/types";
import { nextRetryDelay } from "@/lib/retry-delay";

const a = vi.hoisted(() => ({ mode: "live", listCampaigns: vi.fn(), listAdGroups: vi.fn(), listAds: vi.fn(), listLeadForms: vi.fn(), getDailyMetrics: vi.fn(), listLeads: vi.fn(), listAdAccounts: vi.fn(), grantedPermissions: vi.fn() }));
vi.mock("@/lib/composio", async (original) => ({ ...(await original<typeof import("@/lib/composio")>()), adapter: async () => a }));
const { runSyncJob } = await import("@/lib/sync/engine");

const made: string[] = [];
const people: string[] = [];
let ws: string, conn: string, acc: string;
const run = async (v: Partial<typeof syncJobs.$inferInsert>) => {
  const [j] = await db.insert(syncJobs).values({ workspaceId: ws, connectionId: conn, adAccountId: acc, kind: "METRICS", idempotencyKey: crypto.randomUUID(), ...v }).returning();
  const result = await runSyncJob(j!.id);
  return { result, job: (await db.select().from(syncJobs).where(eq(syncJobs.id, j!.id)))[0]! };
};
const metric = (id: string, date: string, spend = 1) => ({ campaignExternalId: id, campaignName: `Name ${id}`, date, impressions: 1, reach: 1, clicks: 1, spend, leads: 0 });
const lead = (id: string, createdAt: string) => ({ externalId: id, createdAt, formExternalId: "f1", fields: [], raw: {} });

beforeEach(async () => {
  ws = (await db.insert(workspaces).values({ name: "Sync", slug: `sync-${crypto.randomUUID()}` }).returning())[0]!.id;
  made.push(ws);
  conn = (await db.insert(integrationConnections).values({ workspaceId: ws, provider: "META_ADS", status: "ACTIVE", composioUserId: ws, composioConnectedAccountId: ws, grantedScopesSummary: "ads_read,leads_retrieval" }).returning())[0]!.id;
  acc = (await db.insert(adAccounts).values({ workspaceId: ws, connectionId: conn, provider: "META_ADS", externalId: "act_1", name: "A" }).returning())[0]!.id;
  for (const f of [a.listAdAccounts, a.grantedPermissions, a.listAdGroups, a.listAds, a.listLeadForms, a.getDailyMetrics, a.listLeads]) f.mockReset().mockResolvedValue([]);
  a.listCampaigns.mockReset().mockResolvedValue([{ externalId: "c1", name: "C1" }]);
});
afterAll(async () => {
  for (const id of made) await db.delete(workspaces).where(eq(workspaces.id, id));
  for (const id of people) await db.delete(users).where(eq(users.id, id));
});

it("keeps the spend of campaigns deleted on the platform", async () => {
  a.getDailyMetrics.mockResolvedValue([metric("c1", "2026-12-01"), metric("gone", "2026-12-01", 2.89), metric("c1", "2026-12-01", 5)]);
  const { result } = await run({ rangeStart: "2026-12-01", rangeEnd: "2026-12-02" });
  expect(result).toMatchObject({ status: "SUCCESS", rows: 2 });
  const [gone] = await db.select().from(campaigns).where(and(eq(campaigns.adAccountId, acc), eq(campaigns.externalId, "gone")));
  expect(gone).toMatchObject({ name: "Name gone", status: "DELETED" });
  const spend = (await db.select().from(campaignMetricDaily).where(eq(campaignMetricDaily.workspaceId, ws))).map((m) => Number(m.spend));
  expect(spend.sort()).toEqual([2.89, 5]);
});

it("imports history newest first and continues where a stopped job left off", async () => {
  a.getDailyMetrics.mockResolvedValueOnce([]).mockRejectedValueOnce(new ProviderError("PROVIDER_OUTAGE", "timeout", true));
  const { job } = await run({ rangeStart: "2026-03-01", rangeEnd: "2026-12-18" });
  expect(job).toMatchObject({ status: "QUEUED", rangeStart: "2026-03-01", rangeEnd: "2026-09-19" });
  a.getDailyMetrics.mockClear().mockResolvedValue([]);
  await runSyncJob(job.id);
  expect(a.getDailyMetrics.mock.calls.map((c) => [c[2], c[3]])).toEqual([["2026-06-22", "2026-09-19"], ["2026-03-24", "2026-06-21"], ["2026-03-01", "2026-03-23"]]);
});

it("asks for shorter periods when Meta says there is too much data", async () => {
  a.getDailyMetrics.mockImplementation(async (_c: unknown, _a: string, from: string, to: string) => {
    if (from !== to) throw new ProviderError("UNKNOWN", "Please reduce the amount of data you're asking for, then retry your request", true);
    return [metric("c1", from)];
  });
  expect((await run({ rangeStart: "2026-12-01", rangeEnd: "2026-12-05" })).result).toMatchObject({ status: "SUCCESS", rows: 5 });
});

it("reads each form from its own position, and one broken form doesn't stop the rest", async () => {
  await db.insert(leadForms).values(["f1", "f2", "bad"].map((externalId) => ({ workspaceId: ws, adAccountId: acc, externalId, name: externalId })));
  a.listLeads.mockImplementation(async (_c: unknown, _a: string, o: { forms: { externalId: string }[] }) => {
    const id = o.forms[0]!.externalId;
    if (id === "bad") throw new ProviderError("PERMISSION", "no access");
    return id === "f1" ? [lead("l2", "2026-12-02T10:00:00.000Z"), lead("l1", "2026-12-01T10:00:00.000Z")] : [];
  });
  const first = await run({ kind: "LEADS" });
  expect(first.job).toMatchObject({ status: "PARTIAL", rowsUpserted: 2 });
  expect(first.job.errorMessage).toContain("1 of 3 forms: bad");
  a.listLeads.mockClear();
  expect((await run({ kind: "LEADS" })).result.rows).toBe(0);
  const since = Object.fromEntries(a.listLeads.mock.calls.map((c) => [c[2].forms[0].externalId, +c[2].since]));
  expect(since.f1).toBe(Date.parse("2026-12-02T09:00:00.000Z"));
  expect(since.f2).toBeLessThan(since.f1!);
  expect(await db.select().from(leads).where(eq(leads.workspaceId, ws))).toHaveLength(2);
});

it("says so when Meta hasn't allowed reading leads, instead of reporting 0", async () => {
  await db.update(integrationConnections).set({ grantedScopesSummary: "ads_read" }).where(eq(integrationConnections.id, conn));
  const { job } = await run({ kind: "LEADS" });
  expect(job).toMatchObject({ status: "FAILED", errorClass: "PERMISSION" });
  expect(job.errorMessage).toContain("permission to read leads");
});

const inbox = async (role: "OWNER" | "AGENT", locale = "en") => {
  const [u] = await db.insert(users).values({ email: `${crypto.randomUUID()}@t.test`, name: "T", passwordHash: "x", locale }).returning();
  people.push(u!.id);
  await db.insert(memberships).values({ workspaceId: ws, userId: u!.id, role });
  return async () => (await db.select().from(notifications).where(eq(notifications.userId, u!.id))).map((n) => n.title);
};

it("alerts owners once a day, in their language, when a sync gives up", async () => {
  const [en, fr, agent] = [await inbox("OWNER"), await inbox("OWNER", "fr"), await inbox("AGENT")];
  a.getDailyMetrics.mockRejectedValue(new ProviderError("PROVIDER_OUTAGE", "timeout", true));
  const { job } = await run({});
  expect(await en()).toEqual([]);
  for (let i = 0; i < 4; i++) await runSyncJob(job.id);
  a.getDailyMetrics.mockRejectedValue(new ProviderError("VALIDATION", "bad request"));
  await run({});
  expect(await en()).toEqual(["Performance metrics didn't sync (A)"]);
  expect(await fr()).toEqual(["Échec de synchronisation : Statistiques (A)"]);
  expect(await agent()).toEqual([]);
});

it("alerts once about an empty ad account and about missing lead access", async () => {
  const titles = await inbox("OWNER");
  a.listCampaigns.mockResolvedValue([]);
  a.grantedPermissions.mockResolvedValue(["ads_read"]);
  for (let i = 0; i < 2; i++) {
    await run({ kind: "STRUCTURE" });
    await run({ kind: "DISCOVER" });
  }
  await run({ kind: "LEADS" });
  expect((await titles()).sort()).toEqual(["A has nothing to import", "Your leads aren't coming in"]);
});

it("tries a failed page again by itself three times, then waits for the visitor", () => {
  expect([0, 1, 2, 3, 9].map(nextRetryDelay)).toEqual([1500, 4000, 8000, null, null]);
});
