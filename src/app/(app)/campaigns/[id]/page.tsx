import { and, asc, desc, eq, gte, lte, sql } from "drizzle-orm";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { adAccounts, adGroups, campaignMetricDaily, campaigns, leads } from "@/lib/db/schema";
import { requireSession } from "@/lib/auth/session";
import { getT } from "@/lib/i18n/server";
import { fmtMoney, fmtNum, fmtPct, fmtRelative } from "@/lib/format";
import { safeDiv, toNum } from "@/lib/utils";
import { PageHeader, Panel, PanelHeader } from "@/components/ui/panel";
import { RangeFilter } from "@/components/app/filters";
import { Kpi, KpiRow } from "@/components/app/kpi";
import { SpendLeadsChart, HBarChart } from "@/components/app/charts";
import { ProviderTag, StatusBadge } from "@/components/app/status";
import { parseRange, pctChange, previous, type Range } from "@/server/queries";
import type { DictKey } from "@/lib/i18n/dict";

export const metadata = { title: "Campaign" };

/** "OUTCOME_LEADS" → "Leads" */
const plain = (v: string) => {
  const w = v.replace(/^OUTCOME_/, "").replace(/_/g, " ").toLowerCase();
  return w.charAt(0).toUpperCase() + w.slice(1);
};

export default async function CampaignPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await requireSession("campaigns.view");
  const t = await getT();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const r: Range = { ...parseRange(await searchParams), platform: "ALL" };
  const p = previous(r);
  const [row] = await db
    .select({ c: campaigns, a: adAccounts })
    .from(campaigns)
    .innerJoin(adAccounts, eq(adAccounts.id, campaigns.adAccountId))
    .where(and(eq(campaigns.id, id), eq(campaigns.workspaceId, s.workspace.id)));
  if (!row) notFound();
  const cur = row.a.currency ?? s.workspace.currency;
  const from = (x: typeof r) => new Date(x.from + "T00:00:00Z");
  const to = (x: typeof r) => new Date(x.to + "T23:59:59Z");

  const metricTotals = async (x: typeof r) => {
    const [m] = await db
      .select({ spend: sql<string>`coalesce(sum(spend),0)`, impressions: sql<string>`coalesce(sum(impressions),0)`, clicks: sql<string>`coalesce(sum(clicks),0)` })
      .from(campaignMetricDaily)
      .where(and(eq(campaignMetricDaily.campaignId, id), gte(campaignMetricDaily.date, x.from), lte(campaignMetricDaily.date, x.to)));
    const [l] = await db
      .select({ n: sql<string>`count(*)`, q: sql<string>`count(*) filter (where qualified_at is not null)`, w: sql<string>`count(*) filter (where status='WON')` })
      .from(leads)
      .where(and(eq(leads.campaignId, id), sql`merged_into_id is null`, gte(leads.submittedAt, from(x)), lte(leads.submittedAt, to(x))));
    return { spend: toNum(m?.spend), impressions: toNum(m?.impressions), clicks: toNum(m?.clicks), leads: toNum(l?.n), qualified: toNum(l?.q), won: toNum(l?.w) };
  };

  const [cur0, prev0, daily, dailyLeads, groups, byStatus, recent] = await Promise.all([
    metricTotals(r),
    metricTotals(p),
    db.select().from(campaignMetricDaily).where(and(eq(campaignMetricDaily.campaignId, id), gte(campaignMetricDaily.date, r.from), lte(campaignMetricDaily.date, r.to))).orderBy(asc(campaignMetricDaily.date)),
    db
      .select({ d: sql<string>`to_char((submitted_at at time zone ${s.workspace.timezone})::date,'YYYY-MM-DD')`, n: sql<string>`count(*)` })
      .from(leads)
      .where(and(eq(leads.campaignId, id), sql`merged_into_id is null`, gte(leads.submittedAt, from(r)), lte(leads.submittedAt, to(r))))
      .groupBy(sql`1`),
    db
      .select({
        id: adGroups.id,
        name: adGroups.name,
        status: adGroups.status,
        ads: sql<string>`(select count(*) from ads a where a.ad_group_id = "ad_groups"."id")`,
        leads: sql<string>`(select count(*) from leads l where l.ad_group_id = "ad_groups"."id" and l.merged_into_id is null and l.submitted_at between ${from(r).toISOString()} and ${to(r).toISOString()})`,
        won: sql<string>`(select count(*) from leads l where l.ad_group_id = "ad_groups"."id" and l.status = 'WON' and l.merged_into_id is null and l.submitted_at between ${from(r).toISOString()} and ${to(r).toISOString()})`,
      })
      .from(adGroups)
      .where(eq(adGroups.campaignId, id))
      .orderBy(asc(adGroups.name)),
    db
      .select({ status: leads.status, n: sql<string>`count(*)` })
      .from(leads)
      .where(and(eq(leads.campaignId, id), sql`merged_into_id is null`, gte(leads.submittedAt, from(r)), lte(leads.submittedAt, to(r))))
      .groupBy(leads.status),
    db
      .select({ id: leads.id, name: leads.fullName, status: leads.status, at: leads.submittedAt })
      .from(leads)
      .where(and(eq(leads.campaignId, id), sql`merged_into_id is null`))
      .orderBy(desc(leads.submittedAt))
      .limit(8),
  ]);

  const adStatus = (v: string) => (/^(ACTIVE|ENABLED)$/.test(v) ? t("adStatus.on") : /PAUSED$/.test(v) ? t("adStatus.paused") : /^(DELETED|REMOVED|ARCHIVED)$/.test(v) ? t("adStatus.off") : plain(v));
  const lm = new Map(dailyLeads.map((x) => [x.d, toNum(x.n)]));
  const dm = new Map(daily.map((x) => [String(x.date), toNum(x.spend)]));
  const trend: { date: string; meta: number; google: number; leads: number }[] = [];
  for (let d = new Date(r.from + "T00:00:00Z"); d.toISOString().slice(0, 10) <= r.to; d = new Date(d.getTime() + 86400_000)) {
    const k = d.toISOString().slice(0, 10);
    const spend = dm.get(k) ?? 0;
    trend.push({ date: k, meta: row.c.provider === "META_ADS" ? spend : 0, google: row.c.provider === "GOOGLE_ADS" ? spend : 0, leads: lm.get(k) ?? 0 });
  }
  const order = ["NEW", "CONTACTING", "QUALIFIED", "APPOINTMENT", "WON", "DISQUALIFIED", "LOST"];
  const statusData = order.map((st) => ({ name: t(`status.${st}` as DictKey), value: toNum(byStatus.find((b) => b.status === st)?.n), highlight: st === "WON" })).filter((x) => x.value > 0);

  return (
    <>
      <Link href="/campaigns" className="mb-4 inline-flex items-center gap-1.5 text-[13px] text-mute hover:text-ink"><ArrowLeft className="size-4" />{t("campaigns.title")}</Link>
      <PageHeader
        title={row.c.name}
        sub={
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <ProviderTag provider={row.c.provider} />
            <span>{row.a.name}</span>
            {row.c.objective && <span>{t("campaigns.objective")}: {plain(row.c.objective)}</span>}
            {row.c.dailyBudget && <span>{t("campaigns.budget")}: {fmtMoney(Number(row.c.dailyBudget), cur, t.locale)}</span>}
            {row.c.status && <span>{adStatus(row.c.status)}</span>}
          </span>
        }
        actions={<RangeFilter showPlatform={false} />}
      />
      <KpiRow>
        <Kpi label={t("kpi.spend")} value={fmtMoney(cur0.spend, cur, t.locale, true)} delta={pctChange(cur0.spend, prev0.spend)} goodWhenUp={false} />
        <Kpi label={t("kpi.ctr")} value={fmtPct(safeDiv(cur0.clicks, cur0.impressions), t.locale, 2)} delta={pctChange(safeDiv(cur0.clicks, cur0.impressions), safeDiv(prev0.clicks, prev0.impressions))} />
        <Kpi label={t("kpi.leads")} value={fmtNum(cur0.leads, t.locale)} delta={pctChange(cur0.leads, prev0.leads)} />
        <Kpi label={t("kpi.cpl")} value={fmtMoney(safeDiv(cur0.spend, cur0.leads), cur, t.locale)} delta={pctChange(safeDiv(cur0.spend, cur0.leads), safeDiv(prev0.spend, prev0.leads))} goodWhenUp={false} />
        <Kpi label={t("kpi.cpql")} value={fmtMoney(safeDiv(cur0.spend, cur0.qualified), cur, t.locale)} delta={pctChange(safeDiv(cur0.spend, cur0.qualified), safeDiv(prev0.spend, prev0.qualified))} goodWhenUp={false} />
        <Kpi label={t("kpi.costPerCustomer")} value={fmtMoney(safeDiv(cur0.spend, cur0.won), cur, t.locale)} delta={pctChange(safeDiv(cur0.spend, cur0.won), safeDiv(prev0.spend, prev0.won))} goodWhenUp={false} />
      </KpiRow>
      <p className="mt-2 text-xs text-mute">{t("campaigns.compare", { n: r.days })}</p>

      <div className="mt-6 grid gap-6 xl:grid-cols-[1.6fr_1fr]">
        <Panel>
          <PanelHeader title={t("campaigns.daily")} />
          <div className="px-3 pb-4"><SpendLeadsChart data={trend} currency={cur} /></div>
        </Panel>
        <Panel>
          <PanelHeader title={t("campaigns.leadsBreakdown")} />
          <div className="px-4 pb-4"><HBarChart data={statusData} format="num" /></div>
        </Panel>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[1.6fr_1fr]">
        <Panel className="overflow-hidden">
          <PanelHeader title={t("campaigns.adGroups")} />
          <table className="num w-full text-[13px]">
            <thead>
              <tr className="border-y border-line bg-paper/60 text-xs text-mute">
                <th className="px-5 py-2 text-left font-medium">{t("leads.name")}</th>
                <th className="px-3 py-2 text-right font-medium">{t("campaigns.ads")}</th>
                <th className="px-3 py-2 text-right font-medium">{t("kpi.leads")}</th>
                <th className="px-5 py-2 text-right font-medium">{t("team.won")}</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <tr key={g.id} className="border-b border-line/70 last:border-0">
                  <td className="px-5 py-2.5"><span className="font-medium">{g.name}</span> <span className="text-xs text-mute">{g.status && adStatus(g.status)}</span></td>
                  <td className="px-3 py-2.5 text-right">{g.ads}</td>
                  <td className="px-3 py-2.5 text-right">{fmtNum(toNum(g.leads), t.locale)}</td>
                  <td className="px-5 py-2.5 text-right">{fmtNum(toNum(g.won), t.locale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
        <Panel>
          <PanelHeader title={t("leads.title")} action={<Link href={`/leads?campaign=${id}`} className="text-[13px] text-azure hover:underline">{t("leads.view.all")}</Link>} />
          <ul className="px-5 pb-4">
            {recent.map((l) => (
              <li key={l.id} className="border-t border-line/70 first:border-0">
                <Link href={`/leads/${l.id}`} className="flex items-center justify-between gap-3 py-2 hover:text-azure">
                  <span className="min-w-0 truncate text-[13px] font-medium">{l.name}</span>
                  <span className="flex shrink-0 items-center gap-3"><StatusBadge status={l.status} /><span className="w-24 text-right text-xs text-mute">{fmtRelative(l.at, t.locale)}</span></span>
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
    </>
  );
}
