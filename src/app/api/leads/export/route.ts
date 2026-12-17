import { eq } from "drizzle-orm";
import Papa from "papaparse";
import { db } from "@/lib/db";
import { adGroups, campaigns, leads, users } from "@/lib/db/schema";
import { AuthError, authorize } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { audit } from "@/lib/audit";
import { buildLeadWhere, leadOrder, type LeadParams } from "@/server/lead-filters";
import { maskEmail, maskPhone } from "@/lib/utils";

export const dynamic = "force-dynamic";

/** Neutralise spreadsheet formula injection in exported cells. */
const safe = (v: unknown) => {
  const s = v == null ? "" : String(v);
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
};

export async function GET(req: Request) {
  let s;
  try {
    s = await authorize("leads.export");
  } catch (e) {
    return new Response(e instanceof AuthError ? e.message : "Unauthorized", { status: 403 });
  }
  const params = Object.fromEntries(new URL(req.url).searchParams) as LeadParams;
  const rows = await db
    .select({
      id: leads.id,
      name: leads.fullName,
      phone: leads.phone,
      email: leads.email,
      city: leads.city,
      interest: leads.productInterest,
      source: leads.source,
      campaign: campaigns.name,
      adGroup: adGroups.name,
      status: leads.status,
      outcome: leads.outcome,
      priority: leads.priority,
      owner: users.name,
      submittedAt: leads.submittedAt,
      firstContactedAt: leads.firstContactedAt,
      convertedAt: leads.convertedAt,
      dealValue: leads.dealValue,
      externalLeadId: leads.externalLeadId,
      tags: leads.tags,
    })
    .from(leads)
    .leftJoin(users, eq(users.id, leads.ownerId))
    .leftJoin(campaigns, eq(campaigns.id, leads.campaignId))
    .leftJoin(adGroups, eq(adGroups.id, leads.adGroupId))
    .where(buildLeadWhere(s, params))
    .orderBy(leadOrder(params.sort))
    .limit(50_000);
  const pii = can(s.role, "leads.viewPII");
  const csv = Papa.unparse(
    rows.map((r) => ({
      ...Object.fromEntries(Object.entries(r).map(([k, v]) => [k, safe(v instanceof Date ? v.toISOString() : Array.isArray(v) ? v.join("|") : v)])),
      phone: safe(pii ? r.phone : maskPhone(r.phone)),
      email: safe(pii ? r.email : maskEmail(r.email)),
    })),
  );
  await audit({ workspaceId: s.workspace.id, userId: s.user.id }, "lead.export", { type: "lead" }, { count: rows.length, filters: params });
  const stamp = new Date().toISOString().slice(0, 10);
  return new Response("﻿" + csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="leads-${stamp}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
