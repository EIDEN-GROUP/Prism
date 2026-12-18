"use server";
import { createHash } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { authorize } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { adGroups, ads, campaigns, leadForms, leads } from "@/lib/db/schema";
import { ingestLead } from "@/lib/leads/core";
import { run } from "./action";

const ext = z.string().regex(/^\d{5,30}$/).nullable();
const rowZ = z.object({
  externalId: ext,
  createdAt: z.iso.datetime().nullable(),
  campaignId: ext,
  adGroupId: ext,
  adId: ext,
  formId: ext,
  fields: z.array(z.object({ key: z.string().max(200), label: z.string().max(200), value: z.string().max(2000) })).min(1).max(60),
});

/** Adds one batch from a lead file. Safe to repeat: leads already here are counted, not added again. */
export async function importLeads(input: z.input<typeof rowZ>[]) {
  return run(async () => {
    const s = await authorize("leads.assign");
    const ws = s.workspace.id;
    const rows = z.array(rowZ).min(1).max(100).parse(input).map((r) => ({ ...r, metaId: r.formId ? r.externalId : null })).map((r) => ({
      ...r,
      // Only Meta's files name the lead form. Another tool's "id" column must not pass for a Meta lead.
      source: r.metaId ? ("META_ADS" as const) : ("IMPORT" as const),
      // Without an id from Meta, the content itself identifies the row when a file is sent twice.
      key: r.metaId ?? `file:${createHash("sha256").update(JSON.stringify([r.createdAt, r.fields])).digest("hex")}`,
    }));
    const ids = (k: "campaignId" | "adGroupId" | "adId" | "formId") => [...new Set(rows.map((r) => r[k]).filter((x) => x != null))];
    const [known, camps, groups, adRows, forms] = await Promise.all([
      db.select({ ext: leads.externalLeadId }).from(leads).where(and(eq(leads.workspaceId, ws), inArray(leads.externalLeadId, rows.map((r) => r.key)))),
      db.select({ id: campaigns.id, ext: campaigns.externalId, account: campaigns.adAccountId }).from(campaigns).where(and(eq(campaigns.workspaceId, ws), inArray(campaigns.externalId, ids("campaignId")))),
      db.select({ id: adGroups.id, ext: adGroups.externalId }).from(adGroups).where(and(eq(adGroups.workspaceId, ws), inArray(adGroups.externalId, ids("adGroupId")))),
      db.select({ id: ads.id, ext: ads.externalId }).from(ads).where(and(eq(ads.workspaceId, ws), inArray(ads.externalId, ids("adId")))),
      db.select({ id: leadForms.id, ext: leadForms.externalId }).from(leadForms).where(and(eq(leadForms.workspaceId, ws), inArray(leadForms.externalId, ids("formId")))),
    ]);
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
        createdByUserId: s.user.id,
      });
      if (res.created) created++;
    }
    await audit({ workspaceId: ws, userId: s.user.id }, "lead.import", undefined, { rows: rows.length, created });
    revalidatePath("/leads");
    return { created, existing: rows.length - created };
  });
}
