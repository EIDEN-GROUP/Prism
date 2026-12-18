import "server-only";
import { and, eq, gte, isNull, lte, sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { adAccounts, campaignMetricDaily, campaigns, leads } from "@/lib/db/schema";
import type { SessionContext } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { toNum } from "@/lib/utils";

export type Range = { from: string; to: string; days: number; platform: "ALL" | "META_ADS" | "GOOGLE_ADS"; key: string };

const iso = (d: Date) => d.toISOString().slice(0, 10);

export function parseRange(sp: Record<string, string | string[] | undefined>): Range {
  const key = typeof sp.range === "string" ? sp.range : "30";
  const platform = sp.platform === "META_ADS" || sp.platform === "GOOGLE_ADS" ? sp.platform : "ALL";
  const today = new Date();
  if (key === "month") {
    const from = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
    const days = Math.round((today.getTime() - from.getTime()) / 86400_000) + 1;
    return { from: iso(from), to: iso(today), days, platform, key };
  }
  if (key === "custom" && typeof sp.from === "string" && typeof sp.to === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.from) && /^\d{4}-\d{2}-\d{2}$/.test(sp.to)) {
    const days = Math.max(1, Math.round((Date.parse(sp.to) - Date.parse(sp.from)) / 86400_000) + 1);
    return { from: sp.from, to: sp.to, days, platform, key };
  }
  const days = [7, 30, 90].includes(Number(key)) ? Number(key) : 30;
  return { from: iso(new Date(today.getTime() - (days - 1) * 86400_000)), to: iso(today), days, platform, key: String(days) };
}

export function previous(r: Range): Range {
  const to = new Date(Date.parse(r.from) - 86400_000);
  const from = new Date(to.getTime() - (r.days - 1) * 86400_000);
  return { ...r, from: iso(from), to: iso(to) };
}

const startOf = (d: string) => new Date(d + "T00:00:00Z");
const endOf = (d: string) => new Date(d + "T23:59:59.999Z");

/** Agents only see their own leads anywhere in the app. */
export function leadScope(s: SessionContext): SQL {
  const base = and(eq(leads.workspaceId, s.workspace.id), isNull(leads.mergedIntoId))!;
  return can(s.role, "leads.viewAll") ? base : and(base, eq(leads.ownerId, s.user.id))!;
}

function metricWhere(wsId: string, r: Range) {
  return and(
    eq(campaignMetricDaily.workspaceId, wsId),
    gte(campaignMetricDaily.date, r.from),
    lte(campaignMetricDaily.date, r.to),
    r.platform !== "ALL" ? eq(campaigns.provider, r.platform) : undefined,
  );
}
function leadWhere(s: SessionContext, r: Range) {
  return and(
    leadScope(s),
    gte(leads.submittedAt, startOf(r.from)),
    lte(leads.submittedAt, endOf(r.to)),
    r.platform !== "ALL" ? eq(leads.source, r.platform) : undefined,
  );
}

/** Adds up spend without mixing currencies: `spend` is null when more than one currency has spend. */
export function sumSpend(rows: { currency: string | null; spend: unknown }[], fallback: string) {
  const by = new Map<string, number>();
  for (const x of rows) if (toNum(x.spend)) by.set(x.currency ?? fallback, (by.get(x.currency ?? fallback) ?? 0) + toNum(x.spend));
  const spendBy = [...by].map(([currency, spend]) => ({ currency, spend }));
  if (spendBy.length > 1) return { spend: null, currency: null, spendBy };
  return { spend: spendBy[0]?.spend ?? 0, currency: spendBy[0]?.currency ?? fallback, spendBy };
}

export async function adTotals(s: SessionContext, r: Range) {
  const rows = await db
    .select({
      currency: adAccounts.currency,
      spend: sql<string>`coalesce(sum(${campaignMetricDaily.spend}),0)`,
      impressions: sql<string>`coalesce(sum(${campaignMetricDaily.impressions}),0)`,
      clicks: sql<string>`coalesce(sum(${campaignMetricDaily.clicks}),0)`,
      platformLeads: sql<string>`coalesce(sum(${campaignMetricDaily.platformLeads}),0)`,
      fetchedAt: sql<Date | null>`max(${campaignMetricDaily.fetchedAt})`,
    })
    .from(campaignMetricDaily)
    .innerJoin(campaigns, eq(campaigns.id, campaignMetricDaily.campaignId))
    .innerJoin(adAccounts, eq(adAccounts.id, campaigns.adAccountId))
    .where(metricWhere(s.workspace.id, r))
    .groupBy(adAccounts.currency);
  const fetched = rows.filter((x) => x.fetchedAt).map((x) => +new Date(x.fetchedAt!));
  return {
    ...sumSpend(rows, s.workspace.currency),
    impressions: rows.reduce((n, x) => n + toNum(x.impressions), 0),
    clicks: rows.reduce((n, x) => n + toNum(x.clicks), 0),
    platformLeads: rows.reduce((n, x) => n + toNum(x.platformLeads), 0),
    fetchedAt: fetched.length ? new Date(Math.max(...fetched)) : null,
  };
}

export async function funnel(s: SessionContext, r: Range) {
  const [f] = await db
    .select({
      leads: sql<string>`count(*)`,
      contacted: sql<string>`count(*) filter (where ${leads.firstContactedAt} is not null)`,
      qualified: sql<string>`count(*) filter (where ${leads.qualifiedAt} is not null)`,
      appointment: sql<string>`count(*) filter (where ${leads.appointmentAt} is not null)`,
      won: sql<string>`count(*) filter (where ${leads.status} = 'WON')`,
      revenue: sql<string>`coalesce(sum(${leads.dealValue}) filter (where ${leads.status} = 'WON'),0)`,
      responseMin: sql<string | null>`percentile_cont(0.5) within group (order by extract(epoch from (${leads.firstContactedAt} - ${leads.submittedAt}))/60) filter (where ${leads.firstContactedAt} is not null)`,
    })
    .from(leads)
    .where(leadWhere(s, r));
  return {
    leads: toNum(f?.leads),
    contacted: toNum(f?.contacted),
    qualified: toNum(f?.qualified),
    appointment: toNum(f?.appointment),
    won: toNum(f?.won),
    revenue: toNum(f?.revenue),
    responseMin: f?.responseMin != null ? toNum(f.responseMin) : null,
  };
}

export async function dailyTrend(s: SessionContext, r: Range) {
  const spend = await db
    .select({ date: campaignMetricDaily.date, provider: campaigns.provider, spend: sql<string>`sum(${campaignMetricDaily.spend})` })
    .from(campaignMetricDaily)
    .innerJoin(campaigns, eq(campaigns.id, campaignMetricDaily.campaignId))
    .where(metricWhere(s.workspace.id, r))
    .groupBy(campaignMetricDaily.date, campaigns.provider);
  const tz = s.workspace.timezone;
  const lds = await db
    .select({ date: sql<string>`to_char((${leads.submittedAt} at time zone ${tz})::date, 'YYYY-MM-DD')`, n: sql<string>`count(*)`, won: sql<string>`count(*) filter (where ${leads.status} = 'WON')` })
    .from(leads)
    .where(leadWhere(s, r))
    .groupBy(sql`1`);
  const map = new Map<string, { date: string; meta: number; google: number; leads: number; won: number }>();
  for (let d = startOf(r.from); iso(d) <= r.to; d = new Date(d.getTime() + 86400_000)) {
    map.set(iso(d), { date: iso(d), meta: 0, google: 0, leads: 0, won: 0 });
  }
  for (const x of spend) {
    const row = map.get(String(x.date));
    if (row) row[x.provider === "META_ADS" ? "meta" : "google"] += toNum(x.spend);
  }
  for (const x of lds) {
    const row = map.get(x.date);
    if (!row) continue;
    row.leads += toNum(x.n);
    row.won += toNum(x.won);
  }
  return [...map.values()];
}

export async function platformSplit(s: SessionContext, r: Range) {
  const spend = await db
    .select({ provider: campaigns.provider, currency: adAccounts.currency, spend: sql<string>`sum(${campaignMetricDaily.spend})` })
    .from(campaignMetricDaily)
    .innerJoin(campaigns, eq(campaigns.id, campaignMetricDaily.campaignId))
    .innerJoin(adAccounts, eq(adAccounts.id, campaigns.adAccountId))
    .where(metricWhere(s.workspace.id, { ...r, platform: "ALL" }))
    .groupBy(campaigns.provider, adAccounts.currency);
  const lds = await db
    .select({
      source: leads.source,
      n: sql<string>`count(*)`,
      contacted: sql<string>`count(*) filter (where ${leads.firstContactedAt} is not null)`,
      qualified: sql<string>`count(*) filter (where ${leads.qualifiedAt} is not null)`,
      won: sql<string>`count(*) filter (where ${leads.status}='WON')`,
      revenue: sql<string>`coalesce(sum(${leads.dealValue}) filter (where ${leads.status}='WON'),0)`,
    })
    .from(leads)
    .where(leadWhere(s, { ...r, platform: "ALL" }))
    .groupBy(leads.source);
  const out = (["META_ADS", "GOOGLE_ADS", "MANUAL", "IMPORT"] as const).map((p) => {
    const l = lds.find((x) => x.source === p);
    return {
      provider: p,
      ...sumSpend(spend.filter((x) => x.provider === p), s.workspace.currency),
      leads: toNum(l?.n),
      contacted: toNum(l?.contacted),
      qualified: toNum(l?.qualified),
      won: toNum(l?.won),
      revenue: toNum(l?.revenue),
    };
  });
  return out.filter((x) => x.spend !== 0 || x.leads > 0);
}

export async function campaignTable(s: SessionContext, r: Range) {
  const m = await db
    .select({
      id: campaigns.id,
      name: campaigns.name,
      provider: campaigns.provider,
      status: campaigns.status,
      account: adAccounts.name,
      currency: adAccounts.currency,
      spend: sql<string>`coalesce(sum(${campaignMetricDaily.spend}),0)`,
      impressions: sql<string>`coalesce(sum(${campaignMetricDaily.impressions}),0)`,
      clicks: sql<string>`coalesce(sum(${campaignMetricDaily.clicks}),0)`,
      platformLeads: sql<string>`coalesce(sum(${campaignMetricDaily.platformLeads}),0)`,
    })
    .from(campaigns)
    .innerJoin(adAccounts, eq(adAccounts.id, campaigns.adAccountId))
    .leftJoin(
      campaignMetricDaily,
      and(eq(campaignMetricDaily.campaignId, campaigns.id), gte(campaignMetricDaily.date, r.from), lte(campaignMetricDaily.date, r.to)),
    )
    .where(and(eq(campaigns.workspaceId, s.workspace.id), r.platform !== "ALL" ? eq(campaigns.provider, r.platform) : undefined))
    .groupBy(campaigns.id, adAccounts.name, adAccounts.currency);
  const l = await db
    .select({
      campaignId: leads.campaignId,
      n: sql<string>`count(*)`,
      contacted: sql<string>`count(*) filter (where ${leads.firstContactedAt} is not null)`,
      qualified: sql<string>`count(*) filter (where ${leads.qualifiedAt} is not null)`,
      won: sql<string>`count(*) filter (where ${leads.status}='WON')`,
      revenue: sql<string>`coalesce(sum(${leads.dealValue}) filter (where ${leads.status}='WON'),0)`,
    })
    .from(leads)
    .where(and(eq(leads.workspaceId, s.workspace.id), isNull(leads.mergedIntoId), gte(leads.submittedAt, startOf(r.from)), lte(leads.submittedAt, endOf(r.to))))
    .groupBy(leads.campaignId);
  const lm = new Map(l.map((x) => [x.campaignId, x]));
  return m
    .map((c) => {
      const x = lm.get(c.id);
      return {
        ...c,
        spend: toNum(c.spend),
        impressions: toNum(c.impressions),
        clicks: toNum(c.clicks),
        platformLeads: toNum(c.platformLeads),
        leads: toNum(x?.n),
        contacted: toNum(x?.contacted),
        qualified: toNum(x?.qualified),
        won: toNum(x?.won),
        revenue: toNum(x?.revenue),
      };
    })
    .sort((a, b) => b.spend - a.spend);
}

export function pctChange(cur: number | null, prev: number | null) {
  if (cur == null || prev == null || prev === 0) return null;
  const d = (cur - prev) / prev;
  // A 10× swing almost always means the previous period had barely any data; don't headline it.
  return Math.abs(d) > 9.99 ? null : d;
}

export const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);
