import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { SessionContext } from "@/lib/auth/session";

const { session, fake } = vi.hoisted(() => ({ session: {} as SessionContext, fake: { accounts: [] as string[] | null, removed: [] as string[] } }));
vi.mock("@/lib/auth/session", async (original) => ({ ...(await original<object>()), getSession: async () => session }));
vi.mock("@/lib/audit", () => ({ audit: async () => {} }));
vi.mock("@/lib/sync/engine", () => ({ createSyncJob: async () => null, runSyncJob: async () => {} }));
vi.mock("@/lib/composio", () => ({
  adapter: async () => ({
    getConnectionStatus: async () => ({ status: "ACTIVE" }),
    listAdAccounts: async () => { if (!fake.accounts) throw new Error("down"); return fake.accounts.map((externalId) => ({ externalId, name: externalId })); },
    disconnect: async (id: string) => { fake.removed.push(id); },
  }),
}));
import { GET } from "@/app/api/integrations/callback/route";
import { db } from "@/lib/db";
import { adAccounts, integrationConnections, users, workspaces } from "@/lib/db/schema";

const made: string[] = [];
let oldId: string, newId: string, n = 0;
beforeEach(async () => {
  const tag = `${Date.now()}-${n++}`;
  const [w] = await db.insert(workspaces).values({ name: "R", slug: `reconnect-${tag}` }).returning();
  const [u] = await db.insert(users).values({ email: `reconnect-${tag}@t.test`, name: "U", passwordHash: "x" }).returning();
  made.push(w!.id);
  Object.assign(session, { sessionId: "s", user: u, workspace: w, role: "OWNER", teamId: null });
  fake.removed = [];
  const base = { workspaceId: w!.id, provider: "META_ADS" as const, composioUserId: "x" };
  oldId = (await db.insert(integrationConnections).values({ ...base, status: "ACTIVE", composioConnectedAccountId: `old-${tag}` }).returning())[0]!.id;
  newId = (await db.insert(integrationConnections).values({ ...base, status: "PENDING", composioConnectedAccountId: `new-${tag}`, stateNonce: `nonce:${oldId}` }).returning())[0]!.id;
  await db.insert(adAccounts).values([
    { workspaceId: w!.id, connectionId: oldId, provider: "META_ADS", externalId: "act_1", name: "A", selected: true },
    { workspaceId: w!.id, connectionId: oldId, provider: "META_ADS", externalId: "act_2", name: "B", selected: false },
  ]);
});
afterAll(async () => { for (const id of made) await db.delete(workspaces).where(eq(workspaces.id, id)); });
const finish = async () => (await GET(new Request(`http://x/api/integrations/callback?conn=${newId}&state=nonce`))).headers.get("location")!;
const status = async (id: string) => (await db.select().from(integrationConnections).where(eq(integrationConnections.id, id)))[0]?.status;

it("swaps the connection when the new login sees the synced accounts", async () => {
  fake.accounts = ["act_1"];
  expect(await finish()).toContain(`connected=${newId}`);
  expect([await status(oldId), await status(newId)]).toEqual(["REVOKED", "ACTIVE"]);
  expect((await db.select().from(adAccounts).where(eq(adAccounts.connectionId, newId)))).toHaveLength(2);
  expect(fake.removed).toEqual([expect.stringMatching(/^old-/)]);
});

it.each([["sees none of them", [], "error=accounts"], ["can't be checked", null, "error=connect"]])("keeps the working connection when the new login %s", async (_, accounts, error) => {
  fake.accounts = accounts;
  expect(await finish()).toContain(error);
  expect([await status(oldId), await status(newId)]).toEqual(["ACTIVE", undefined]);
  expect((await db.select().from(adAccounts).where(eq(adAccounts.connectionId, oldId)))).toHaveLength(2);
  expect(fake.removed).toEqual([expect.stringMatching(/^new-/)]);
});
