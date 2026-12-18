import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { SessionContext } from "@/lib/auth/session";

const { session, denied } = vi.hoisted(() => ({ session: {} as SessionContext, denied: { on: false } }));
vi.mock("@/lib/auth/session", async (original) => {
  const real = await original<typeof import("@/lib/auth/session")>();
  return { ...real, authorize: async () => { if (denied.on) throw new real.AuthError("no"); return session; } };
});
vi.mock("@/lib/audit", () => ({ audit: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
import { db } from "@/lib/db";
import { adAccounts, campaigns, leads, users, workspaces } from "@/lib/db/schema";
import { decodeFile, parseLeads } from "@/lib/leads/csv";
import { ingestLead } from "@/lib/leads/core";
import { importLeads } from "@/server/import-actions";

const HEAD = "id\tcreated_time\tad_id\tad_name\tadset_id\tadset_name\tcampaign_id\tcampaign_name\tform_id\tform_name\tis_organic\tplatform\tquelle_formation_?\tfull_name\tphone_number\temail\tlead_status";
const META = [
  HEAD,
  "l:111111\t2026-12-01T10:00:00+01:00\tag:1\tAd\tas:2\tSet\tc:333333\tCamp\tf:444444\tForm\tfalse\tfb\tMarketing\tSalma B\tp:+212612345678\tsalma@x.ma\tCREATED",
  "l:222222\t2026-12-02T10:00:00+01:00\tag:1\tAd\tas:2\tSet\tc:333333\tCamp\tf:444444\tForm\tfalse\tig\t\"Design\tweb\"\tOmar\tp:+212698765432\t\tCREATED",
  "l:555555\t2026-12-03T10:00:00+01:00\tag:1\tAd\tas:2\tSet\tc:333333\tCamp\tf:444444\tForm\tfalse\tfb\tMarketing\tNobody\t\t\tCREATED",
].join("\r\n");
const utf16 = (s: string) => new Uint8Array([0xff, 0xfe, ...Buffer.from(s, "utf16le")]).buffer;

let ws: string, user: string;
beforeAll(async () => {
  ws = (await db.insert(workspaces).values({ name: "Import", slug: `import-${Date.now()}` }).returning())[0]!.id;
  const [u] = await db.insert(users).values({ email: `import-${Date.now()}@t.test`, name: "U", passwordHash: "x" }).returning();
  user = u!.id;
  const [w] = await db.select().from(workspaces).where(eq(workspaces.id, ws));
  Object.assign(session, { sessionId: "s", user: u, workspace: w, role: "MANAGER", teamId: null });
  const [a] = await db.insert(adAccounts).values({ workspaceId: ws, provider: "META_ADS", externalId: "act_1", name: "A" }).returning();
  await db.insert(campaigns).values({ workspaceId: ws, adAccountId: a!.id, provider: "META_ADS", externalId: "333333", name: "Camp" });
});
beforeEach(async () => { denied.on = false; await db.delete(leads).where(eq(leads.workspaceId, ws)); });
afterAll(async () => { await db.delete(workspaces).where(eq(workspaces.id, ws)); await db.delete(users).where(eq(users.id, user)); });

it("reads Meta's UTF-16 download: ids, dates, quoted answers, and skips rows nobody can call", () => {
  const { rows, skipped } = parseLeads(decodeFile(utf16(META)));
  expect(skipped).toBe(1);
  expect(rows[0]).toMatchObject({ externalId: "111111", createdAt: "2026-12-01T09:00:00.000Z", campaignId: "333333", formId: "444444" });
  expect(rows[0]!.fields.map((f) => [f.key, f.value])).toEqual([["quelle_formation_?", "Marketing"], ["full_name", "Salma B"], ["phone_number", "+212612345678"], ["email", "salma@x.ma"]]);
  expect(rows[1]!.fields[0]!.value).toBe("Design\tweb");
});

it("reads a plain comma file, and doesn't guess ambiguous dates", () => {
  const { rows } = parseLeads("Name,Phone,Created\nAli,0612345678,05/12/2026\n\n");
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ externalId: null, createdAt: null });
  expect(parseLeads("hello").rows).toEqual([]);
});

it("adds each lead once, links its campaign, and a later sync recognises it", async () => {
  const { rows } = parseLeads(META);
  expect(await importLeads(rows)).toMatchObject({ ok: true, data: { created: 2, existing: 0 } });
  expect(await importLeads(rows)).toMatchObject({ ok: true, data: { created: 0, existing: 2 } });
  expect(await ingestLead({ workspaceId: ws, source: "META_ADS", externalLeadId: "111111", fields: [] })).toMatchObject({ created: false });
  const all = await db.select().from(leads).where(eq(leads.workspaceId, ws));
  expect(all).toHaveLength(2);
  expect(all.find((l) => l.externalLeadId === "111111")).toMatchObject({ fullName: "Salma B", phoneNormalized: "+212612345678", productInterest: "Marketing", source: "META_ADS" });
  expect(all.every((l) => l.campaignId && l.adAccountId)).toBe(true);
});

it("recognises the same file without Meta ids, and refuses bad input or people who may not import", async () => {
  const { rows } = parseLeads("name,phone\nAli,0612345678\nAli,0612345678\nSara,0698765432");
  expect(await importLeads(rows)).toMatchObject({ data: { created: 2, existing: 1 } });
  expect(await importLeads(rows)).toMatchObject({ data: { created: 0, existing: 3 } });
  expect((await importLeads([{ ...rows[0]!, externalId: "'; drop" }])).ok).toBe(false);
  const other = parseLeads("id,name,phone\n111111,Nadia,0611111111").rows;
  expect(await importLeads(other)).toMatchObject({ data: { created: 1 } });
  const [nadia] = await db.select().from(leads).where(eq(leads.phoneNormalized, "+212611111111"));
  expect(nadia).toMatchObject({ source: "IMPORT" });
  expect(nadia!.externalLeadId).toMatch(/^file:/);
  denied.on = true;
  expect((await importLeads(rows)).ok).toBe(false);
});
