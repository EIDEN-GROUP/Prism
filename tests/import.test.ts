import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { runInNewContext } from "node:vm";
import { eq } from "drizzle-orm";
import type { SessionContext } from "@/lib/auth/session";

const { session, denied } = vi.hoisted(() => ({ session: {} as SessionContext, denied: { on: false } }));
vi.mock("@/lib/auth/session", async (original) => {
  const real = await original<typeof import("@/lib/auth/session")>();
  return { ...real, getSession: async () => (denied.on ? null : session), authorize: async () => { if (denied.on) throw new real.AuthError("no"); return session; } };
});
vi.mock("@/lib/audit", () => ({ audit: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
import { db } from "@/lib/db";
import { adAccounts, campaigns, leads, users, workspaces } from "@/lib/db/schema";
import { decodeFile, parseLeads } from "@/lib/leads/csv";
import { ingestLead } from "@/lib/leads/core";
import { verified } from "@/lib/leads/verified";
import { sheetScript } from "@/lib/leads/sheet-script";
import { GET as pulse } from "@/app/api/pulse/route";
import { POST as inbound } from "@/app/api/leads/inbound/route";
import { connectSheet, disconnectSheet, importLeads } from "@/server/import-actions";
import { updateSettings } from "@/server/settings-actions";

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

const post = (key: string, body: unknown) =>
  inbound(new Request("http://x/api/leads/inbound", { method: "POST", headers: { authorization: `Bearer ${key}` }, body: typeof body === "string" ? body : JSON.stringify(body) }));

it("the sheet script sends every row once, and only new rows later", async () => {
  const { data } = (await connectSheet()) as { data: { key: string } };
  const head = ["id", "created_time", "campaign_id", "form_id", "full_name", "phone_number"];
  const row = (i: number) => [`l:7${100000 + i}`, new Date(Date.UTC(2026, 10, 1, 0, i)), "c:333333", "f:444444", `Sheet ${i}`, 212600000000 + i];
  const values: unknown[][] = [head, ...Array.from({ length: 150 }, (_, i) => row(i))];
  const props = new Map<string, string>();
  const requests: { payload: string; headers: { Authorization: string } }[] = [];
  const trigger = { timeBased: () => trigger, everyMinutes: () => trigger, create: () => trigger };
  const google = {
    ScriptApp: { getProjectTriggers: () => [], deleteTrigger: () => {}, newTrigger: () => trigger },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k: string) => props.get(k) ?? null, setProperty: (k: string, v: string) => props.set(k, v), deleteAllProperties: () => props.clear() }) },
    SpreadsheetApp: { getActive: () => ({ getSheets: () => [{ getSheetId: () => 0, getDataRange: () => ({ getValues: () => values }) }] }) },
    UrlFetchApp: { fetch: (_: string, o: (typeof requests)[number]) => requests.push(o) },
  };
  const run = (fn: string) => runInNewContext(`${sheetScript("http://x", data.key)};${fn}()`, { ...google });
  const deliver = async () => {
    const out = [];
    for (const r of requests.splice(0)) out.push(await (await post(r.headers.Authorization.slice(7), r.payload)).json());
    return out;
  };
  run("startPrism");
  expect(await deliver()).toEqual([{ created: 100, existing: 0, skipped: 0 }, { created: 50, existing: 0, skipped: 0 }]);
  run("sendNewLeads");
  expect(requests).toEqual([]);
  values.push(row(150));
  run("sendNewLeads");
  expect(await deliver()).toEqual([{ created: 1, existing: 0, skipped: 0 }]);
  values.splice(1, 100); // rows deleted: it starts over, and nothing is added twice
  run("sendNewLeads");
  expect(await deliver()).toEqual([{ created: 0, existing: 51, skipped: 0 }]);
  const [l] = await db.select().from(leads).where(eq(leads.externalLeadId, "7100000"));
  expect(l).toMatchObject({ source: "META_ADS", phoneNormalized: "+212600000000", submittedAt: new Date(Date.UTC(2026, 10, 1)) });
  expect(l!.campaignId).toBeTruthy();
});

it("refuses wrong, replaced and removed keys, and bad bodies", async () => {
  const key = async () => ((await connectSheet()) as { data: { key: string } }).data.key;
  const old = await key();
  const now = await key();
  const ok = { rows: [["name", "phone"], ["Ali", "0612345678"]] };
  expect((await post(old, ok)).status).toBe(401);
  expect((await post("prism_nope", ok)).status).toBe(401);
  expect((await post(now, "{")).status).toBe(400);
  expect((await post(now, { rows: [] })).status).toBe(400);
  expect((await post(now, { rows: Array(102).fill(["x"]) })).status).toBe(400);
  expect((await post(now, "x".repeat(1024 * 1024 + 1))).status).toBe(413);
  expect((await updateSettings({ slaMinutes: 20 })).ok).toBe(true); // saving settings keeps the sheet connected
  expect((await post(now, ok)).status).toBe(200);
  await disconnectSheet();
  expect((await post(now, ok)).status).toBe(401);
});

it("the pulse changes when a lead arrives or is edited, and needs a session", async () => {
  const v = async () => ((await (await pulse()).json()) as { v: string }).v;
  const a = await v();
  expect(await v()).toBe(a);
  const { id } = await ingestLead({ workspaceId: ws, source: "MANUAL", fullName: "New", phone: "0612345678" });
  const b = await v();
  expect(b).not.toBe(a);
  await db.update(leads).set({ status: "WON" }).where(eq(leads.id, id));
  expect(await v()).not.toBe(b);
  denied.on = true;
  expect((await pulse()).status).toBe(401);
});

it("marks leads that don't match the connected ads, until the platform or a later file confirms them", async () => {
  const marks = async () => Object.fromEntries((await db.select({ n: leads.fullName, v: verified }).from(leads).where(eq(leads.workspaceId, ws))).map((l) => [l.n, l.v]));
  await ingestLead({ workspaceId: ws, source: "MANUAL", fullName: "Hand", phone: "0611111111" });
  await ingestLead({ workspaceId: ws, source: "META_ADS", externalLeadId: "900001", fullName: "Synced", phone: "0611111112", raw: { id: "900001" } });
  const { rows } = parseLeads("id,campaign_id,form_id,full_name,phone_number\nl:900002,c:333333,f:1234567,Known,0611111113\nl:900003,c:999999,f:7654321,Foreign,0611111114\nl:900004,c:888888,f:7654322,Later,0611111115");
  const other = parseLeads("name,phone\nOther,0611111116").rows;
  expect(await importLeads([...rows, ...other])).toMatchObject({ data: { created: 4 } });
  expect(await marks()).toEqual({ Hand: false, Synced: true, Known: true, Foreign: false, Later: false, Other: false });
  // Meta delivers one of them; the other one's campaign is imported and the same file is sent again.
  await ingestLead({ workspaceId: ws, source: "META_ADS", externalLeadId: "900003", fullName: "Foreign", raw: { id: "900003" } });
  const [a] = await db.select().from(adAccounts).where(eq(adAccounts.workspaceId, ws));
  await db.insert(campaigns).values({ workspaceId: ws, adAccountId: a!.id, provider: "META_ADS", externalId: "888888", name: "New" });
  expect(await importLeads([...rows, ...other])).toMatchObject({ data: { created: 0, existing: 4 } });
  expect(await marks()).toEqual({ Hand: false, Synced: true, Known: true, Foreign: true, Later: true, Other: false });
});
