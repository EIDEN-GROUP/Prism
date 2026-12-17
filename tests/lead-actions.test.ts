/** DB-backed: requires DATABASE_URL pointing at a disposable database with migrations applied. */
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { SessionContext } from "@/lib/auth/session";

const { session } = vi.hoisted(() => ({ session: {} as SessionContext }));
vi.mock("@/lib/auth/session", async (original) => ({ ...(await original<object>()), authorize: async () => session, requireSession: async () => session }));
vi.mock("@/lib/audit", () => ({ audit: async () => {} }));
vi.mock("@/lib/composio", () => ({ adapter: async () => ({ disconnect: async () => { throw new Error("Composio is down"); } }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/i18n/server", () => ({ getT: async () => Object.assign((k: string) => k, { locale: "en" }) }));
vi.mock("@/components/app/lead-profile", () => ({ LeadProfile: () => null }));
vi.mock("@/components/app/activities-board", () => ({ ActivitiesBoard: () => null }));

import { db } from "@/lib/db";
import { activities, adAccounts, calls, campaignMetricDaily, campaigns, integrationConnections, leads, notes, notifications, sessions, syncJobs, tasks, users, workspaces } from "@/lib/db/schema";
import { ingestLead } from "@/lib/leads/core";
import { retentionSweep } from "@/lib/sync/engine";
import { disconnect } from "@/server/integration-actions";
import { createLead, logCall, mergeLeads } from "@/server/lead-actions";
import { adTotals, parseRange, platformSplit } from "@/server/queries";
import ActivitiesPage from "@/app/(app)/activities/page";
import LeadPage from "@/app/(app)/leads/[id]/page";

const day = (n: number) => new Date(Date.UTC(2026, 10, n));

beforeAll(async () => {
  const [w] = await db.insert(workspaces).values({ name: "Actions WS", slug: `actions-${Date.now()}` }).returning();
  const [u] = await db.insert(users).values({ email: `owner-${Date.now()}@test.ma`, name: "Owner", passwordHash: "x" }).returning();
  Object.assign(session, { sessionId: "s", user: u, workspace: w, role: "OWNER", teamId: null });
});
afterAll(async () => {
  await db.delete(workspaces).where(eq(workspaces.id, session.workspace.id));
  await db.delete(users).where(eq(users.id, session.user.id));
});

async function lead(v: Partial<typeof leads.$inferInsert> = {}) {
  const [l] = await db.insert(leads).values({ workspaceId: session.workspace.id, source: "MANUAL", fullName: "Test", ...v }).returning();
  return l!;
}
const read = async (id: string) => (await db.select().from(leads).where(eq(leads.id, id)))[0]!;
const won = { status: "WON" as const, outcome: "CUSTOMER", dealValue: "5000.00", qualifiedAt: day(2), appointmentAt: day(3), convertedAt: day(4) };

it("an invalid number disqualifies a new lead but never undoes a sale", async () => {
  const [fresh, sold] = [await lead(), await lead(won)];
  for (const l of [fresh, sold]) expect((await logCall(l.id, { outcome: "INVALID_NUMBER" })).ok).toBe(true);
  expect((await read(fresh.id)).status).toBe("DISQUALIFIED");
  expect(await read(sold.id)).toMatchObject({ status: "WON", dealValue: "5000.00", convertedAt: day(4) });
});

it("merging a won lead moves the sale to the kept lead", async () => {
  const [src, dst] = [await lead(won), await lead({ status: "LOST", lostReason: "price", qualifiedAt: day(5) })];
  expect((await mergeLeads(src.id, dst.id)).ok).toBe(true);
  expect(await read(dst.id)).toMatchObject({ ...won, lostReason: null, mergedIntoId: null });
});

it("merging into a won lead keeps its own sale", async () => {
  const [src, dst] = [await lead({ ...won, dealValue: "1.00" }), await lead(won)];
  expect((await mergeLeads(src.id, dst.id)).ok).toBe(true);
  expect(await read(dst.id)).toMatchObject({ status: "WON", dealValue: "5000.00" });
});

it("viewers never receive an unmasked phone or email", async () => {
  const l = await lead({ phone: "0661234567", phoneNormalized: "+212661234567", email: "salma@x.ma", emailNormalized: "salma@x.ma", rawPayload: { p: "0661234567" } });
  for (const h of [-2, 1, 72]) await db.insert(tasks).values({ workspaceId: session.workspace.id, leadId: l.id, title: "Call", dueAt: new Date(Date.now() + h * 3600_000) });
  const sent = async () =>
    JSON.stringify([await ActivitiesPage({ searchParams: Promise.resolve({}) }), await LeadPage({ params: Promise.resolve({ id: l.id }) })]);
  expect(await sent()).toContain("0661234567");
  session.role = "VIEWER";
  const out = await sent();
  session.role = "OWNER";
  expect(out).toContain("•••");
  expect(out).not.toMatch(/661234567|salma@/);
});

it("an answered call means answered, and keeps a judgement already made", async () => {
  const [missed, refused] = [await lead({ outcome: "NO_ANSWER" }), await lead({ outcome: "NOT_INTERESTED", status: "CONTACTING" })];
  for (const l of [missed, refused]) await logCall(l.id, { outcome: "ANSWERED" });
  expect((await read(missed.id)).outcome).toBe("ANSWERED");
  expect((await read(refused.id)).outcome).toBe("NOT_INTERESTED");
});

it("tells an agent when a contact belongs to someone else", async () => {
  await lead({ phone: "0677000001", phoneNormalized: "+212677000001" });
  const add = () => createLead({ fullName: "Same Person", phone: "677000001" });
  expect(await add()).toMatchObject({ ok: true, data: { duplicate: true } });
  session.role = "AGENT";
  const r = await add();
  session.role = "OWNER";
  expect(r).toMatchObject({ ok: false, error: expect.stringContaining("already in the CRM") });
});

it("alerts for a fresh lead but not for imported history", async () => {
  const add = (days: number) =>
    ingestLead({ workspaceId: session.workspace.id, source: "META_ADS", externalLeadId: `alert-${days}`, fullName: "A", ownerId: session.user.id, submittedAt: new Date(Date.now() - days * 86400_000) });
  const alerts = async (id: string) => (await db.select().from(notifications).where(eq(notifications.href, `/leads/${id}`))).length;
  expect(await alerts((await add(0)).id)).toBe(1);
  expect(await alerts((await add(30)).id)).toBe(0);
});

it("stays connected when Composio can't remove the access", async () => {
  const [c] = await db.insert(integrationConnections).values({ workspaceId: session.workspace.id, provider: "META_ADS", composioUserId: "u", composioConnectedAccountId: `ca-${Date.now()}`, status: "ACTIVE" }).returning();
  expect((await disconnect(c!.id)).ok).toBe(false);
  expect((await db.select().from(integrationConnections).where(eq(integrationConnections.id, c!.id)))[0]!.status).toBe("ACTIVE");
});

it("never adds up spend in different currencies", async () => {
  const workspaceId = session.workspace.id;
  const spend = async (provider: "META_ADS" | "GOOGLE_ADS", currency: string, amount: string) => {
    const [a] = await db.insert(adAccounts).values({ workspaceId, provider, externalId: currency, name: currency, currency }).returning();
    const [c] = await db.insert(campaigns).values({ workspaceId, adAccountId: a!.id, provider, externalId: "c", name: "C" }).returning();
    await db.insert(campaignMetricDaily).values({ workspaceId, campaignId: c!.id, date: new Date().toISOString().slice(0, 10), spend: amount, clicks: 5 });
  };
  const r = parseRange({});
  expect(await adTotals(session, r)).toMatchObject({ spend: 0, currency: "MAD", spendBy: [] });
  await spend("META_ADS", "EUR", "100");
  expect(await adTotals(session, r)).toMatchObject({ spend: 100, currency: "EUR", clicks: 5 });
  await spend("GOOGLE_ADS", "MAD", "300");
  const total = await adTotals(session, r);
  expect(total).toMatchObject({ spend: null, currency: null, clicks: 10 });
  expect(total.spendBy).toHaveLength(2);
  expect((await platformSplit(session, r)).find((x) => x.provider === "META_ADS")).toMatchObject({ spend: 100, currency: "EUR" });
});

it("erases every trace of an old lead and drops expired technical rows", async () => {
  const workspaceId = session.workspace.id;
  const old = new Date(Date.now() - 800 * 86400_000);
  const l = await lead({ fullName: "Salma", phone: "0661999999", submittedAt: old, customFields: { cin: "Salma" }, lostReason: "Salma moved" });
  const keep = await lead({ ...won, fullName: "Customer", submittedAt: old });
  for (const x of [l, keep]) await db.insert(notes).values({ workspaceId, leadId: x.id, body: "Call Salma" });
  await db.insert(calls).values({ workspaceId, leadId: l.id, outcome: "ANSWERED", notes: "Salma" });
  await db.insert(tasks).values({ workspaceId, leadId: l.id, title: "Salma", dueAt: old });
  await db.insert(activities).values({ workspaceId, leadId: l.id, type: "call", data: { outcome: "ANSWERED", notes: "Salma" } });
  await db.insert(notifications).values({ workspaceId, userId: session.user.id, kind: "lead.sla", title: "Salma", href: `/leads/${l.id}` });
  await db.insert(sessions).values([{ id: `old-${l.id}`, userId: session.user.id, workspaceId, expiresAt: old }, { id: `live-${l.id}`, userId: session.user.id, workspaceId, expiresAt: new Date(Date.now() + 1e6) }]);
  await db.insert(syncJobs).values([{ workspaceId, kind: "LEADS", idempotencyKey: `old-${l.id}`, createdAt: old }, { workspaceId, kind: "LEADS", idempotencyKey: `new-${l.id}` }]);

  await retentionSweep();

  const traces = await Promise.all([read(l.id), ...[notes, calls, tasks, activities].map((t) => db.select().from(t).where(eq(t.leadId, l.id))), db.select().from(notifications).where(eq(notifications.href, `/leads/${l.id}`))]);
  expect(JSON.stringify(traces)).not.toMatch(/Salma|0661999999/);
  expect(JSON.stringify(traces)).toContain('"outcome":"ANSWERED"');
  expect((await read(keep.id)).fullName).toBe("Customer");
  expect(await db.select().from(notes).where(eq(notes.leadId, keep.id))).toHaveLength(1);
  expect((await db.select().from(sessions).where(eq(sessions.workspaceId, workspaceId))).map((x) => x.id)).toEqual([`live-${l.id}`]);
  expect((await db.select().from(syncJobs).where(eq(syncJobs.workspaceId, workspaceId))).map((x) => x.idempotencyKey)).toEqual([`new-${l.id}`]);
});
