import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { adGroups, ads, campaigns, leadForms, leads, workspaces } from "@/lib/db/schema";
import { ingestLead } from "./core";

const ext = z.string().regex(/^\d{5,30}$/).nullable();
export const rowZ = z.object({
  externalId: ext,
  createdAt: z.iso.datetime().nullable(),
  campaignId: ext,
  adGroupId: ext,
  adId: ext,
  formId: ext,
  fields: z.array(z.object({ key: z.string().max(200), label: z.string().max(200), value: z.string().max(2000) })).min(1).max(60),
});

/** Adds leads from a file or a connected sheet. Safe to repeat: leads already here are counted, not added again. */
export async function importRows(ws: string, input: z.infer<typeof rowZ>[], userId: string | null) {
  const rows = input.map((r) => ({
    ...r,
    source: r.externalId ? ("META_ADS" as const) : ("IMPORT" as const),
    // Without an id from Meta, the content itself identifies the row when it is sent twice.
    key: r.externalId ?? `file:${createHash("sha256").update(JSON.stringify([r.createdAt, r.fields])).digest("hex")}`,
  }));
  const ids = (k: "campaignId" | "adGroupId" | "adId" | "formId") => [...new Set(rows.map((r) => r[k]).filter((x) => x != null))];
  const [known, camps, groups, adRows, forms] = await Promise.all([
    db.select({ ext: leads.externalLeadId }).from(leads).where(and(eq(leads.workspaceId, ws), inArray(leads.externalLeadId, rows.map((r) => r.key)), or(eq(leads.source, "IMPORT"), isNotNull(leads.campaignId), isNotNull(leads.formId)))),
    db.select({ id: campaigns.id, ext: campaigns.externalId, account: campaigns.adAccountId }).from(campaigns).where(and(eq(campaigns.workspaceId, ws), inArray(campaigns.externalId, ids("campaignId")))),
    db.select({ id: adGroups.id, ext: adGroups.externalId }).from(adGroups).where(and(eq(adGroups.workspaceId, ws), inArray(adGroups.externalId, ids("adGroupId")))),
    db.select({ id: ads.id, ext: ads.externalId }).from(ads).where(and(eq(ads.workspaceId, ws), inArray(ads.externalId, ids("adId")))),
    db.select({ id: leadForms.id, ext: leadForms.externalId }).from(leadForms).where(and(eq(leadForms.workspaceId, ws), inArray(leadForms.externalId, ids("formId")))),
  ]);
  // Leads not matched to an ad yet go through again, in case their campaign has been imported since.
  const have = new Set(known.map((k) => k.ext));
  const find = <T extends { ext: string }>(list: T[], e: string | null) => list.find((x) => x.ext === e);
  let created = 0;
  for (const r of rows) {
    if (have.has(r.key)) continue;
    const camp = find(camps, r.campaignId);
    const at = r.createdAt ? new Date(r.createdAt) : new Date();
    const res = await ingestLead({
      workspaceId: ws,
      source: r.source,
      externalLeadId: r.key,
      submittedAt: at > new Date() ? new Date() : at,
      adAccountId: camp?.account ?? null,
      campaignId: camp?.id ?? null,
      adGroupId: find(groups, r.adGroupId)?.id ?? null,
      adId: find(adRows, r.adId)?.id ?? null,
      formId: find(forms, r.formId)?.id ?? null,
      fields: r.fields,
      createdByUserId: userId,
    });
    if (res.created) created++;
  }
  return { created, existing: rows.length - created };
}

const hashKey = (key: string) => createHash("sha256").update(key).digest("hex");

/** Merged inside the database, so it never overwrites a setting someone saves at the same moment. */
const mergeSettings = (ws: string, patch: object) =>
  db.update(workspaces).set({ settings: sql`${workspaces.settings} || ${JSON.stringify(patch)}::jsonb` }).where(eq(workspaces.id, ws));

/** A new key replaces the old one. Only its hash is kept, so the key is shown once. */
export async function createInboxKey(ws: string) {
  const key = `prism_${randomBytes(32).toString("base64url")}`;
  await mergeSettings(ws, { inboxHash: hashKey(key), inboxAt: null });
  return key;
}
export const removeInboxKey = (ws: string) => mergeSettings(ws, { inboxHash: null, inboxAt: null });
export const markInbox = (ws: string) => mergeSettings(ws, { inboxAt: new Date().toISOString() });

export async function workspaceForKey(key: string) {
  if (!/^prism_[\w-]{43}$/.test(key)) return null;
  const [w] = await db.select({ id: workspaces.id }).from(workspaces).where(sql`${workspaces.settings}->>'inboxHash' = ${hashKey(key)}`);
  return w?.id ?? null;
}
