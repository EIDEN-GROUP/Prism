import { and, eq, gte, lte, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { leads } from "@/lib/db/schema";
import { requireSession } from "@/lib/auth/session";
import { getT } from "@/lib/i18n/server";
import { fmtMoney, fmtNum, fmtPct, fmtSpend } from "@/lib/format";
import { safeDiv, toNum } from "@/lib/utils";
import { PageHeader, Panel, PanelHeader } from "@/components/ui/panel";
import { RangeFilter } from "@/components/app/filters";
import { HBarChart } from "@/components/app/charts";
import { FunnelBars } from "@/components/app/funnel-bars";
import { ProviderTag } from "@/components/app/status";
import { adTotals, campaignTable, funnel, leadScope, parseRange, platformSplit } from "@/server/queries";

export const metadata = { title: "Analytics" };

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await requireSession("analytics.view");
  const t = await getT();
  const r = parseRange(await searchParams);
  const cur = s.workspace.currency;
  const [ads, f, split, camps, cohorts, weeklySpend] = await Promise.all([
    adTotals(s, r),
    funnel(s, r),
    platformSplit(s, r),
    campaignTable(s, r),
    db
      .select({
        week: sql<string>`to_char(date_trunc('week', submitted_at at time zone ${s.workspace.timezone}), 'YYYY-MM-DD')`,
        n: sql<string>`count(*)`,
        contacted: sql<string>`count(*) filter (where first_contacted_at is not null)`,
        qualified: sql<string>`count(*) filter (where qualified_at is not null)`,
        won: sql<string>`count(*) filter (where status='WON')`,
        revenue: sql<string>`coalesce(sum(deal_value) filter (where status='WON'),0)`,
      })
      .from(leads)
      .where(and(leadScope(s), gte(leads.submittedAt, new Date(r.from + "T00:00:00Z")), lte(leads.submittedAt, new Date(r.to + "T23:59:59Z")), r.platform !== "ALL" ? eq(leads.source, r.platform) : undefined))
      .groupBy(sql`1`)
      .orderBy(sql`1 desc`),
    db.execute<{ week: string; spend: string }>(sql`
      select to_char(date_trunc('week', m.date), 'YYYY-MM-DD') as week, sum(m.spend) as spend
      from campaign_metric_daily m join campaigns c on c.id = m.campaign_id
      where m.workspace_id = ${s.workspace.id} and m.date between ${r.from} and ${r.to}
      ${r.platform !== "ALL" ? sql`and c.provider = ${r.platform}` : sql``}
      group by 1`),
  ]);
  const adCur = ads.currency ?? cur;
  // Revenue is in the workspace currency, so a ratio only makes sense when spend is too.
  const roas = (x: { revenue: number; spend: number | null; currency: string | null }) => {
    const v = x.currency === cur ? safeDiv(x.revenue, x.spend ?? 0) : null;
    return v != null ? `${v.toFixed(2)}×` : "—";
  };
  const spendByWeek = new Map([...weeklySpend].map((w) => [w.week, toNum(w.spend)]));
  const defs: [string, string, string][] = t.locale === "fr"
    ? [
        ["CTR", "Clics ÷ impressions × 100", "Définition du clic propre à chaque plateforme."],
        ["CPC", "Dépenses ÷ clics", "Vide si aucun clic."],
        ["CPL", "Dépenses ÷ leads importés dans le CRM sur la période", "Leads du CRM (dédoublonnés), pas les leads déclarés par la plateforme."],
        ["Taux de contact", "Leads contactés au moins une fois ÷ leads reçus", "Plusieurs appels au même lead comptent une fois."],
        ["Taux de qualification", "Leads ayant atteint « Qualifié » ÷ leads reçus", "Un lead qualifié puis perdu reste compté."],
        ["Lead → client", "Leads gagnés ÷ leads reçus (cohorte de réception)", "Basé sur la date de réception, pas de conversion."],
        ["Coût par client", "Dépenses ÷ leads gagnés", "Nécessite une attribution fiable."],
        ["ROAS", "Chiffre d'affaires gagné ÷ dépenses", "Indicatif tant que le CA n'est pas complet."],
      ]
    : [
        ["CTR", "Clicks ÷ impressions × 100", "Uses each platform's own click definition."],
        ["CPC", "Spend ÷ clicks", "Empty when there are no clicks."],
        ["CPL", "Spend ÷ leads imported into the CRM in the period", "CRM (deduplicated) leads, not platform-reported leads."],
        ["Contact rate", "Leads contacted at least once ÷ leads received", "Repeated calls to one lead count once."],
        ["Qualified rate", "Leads that reached Qualified ÷ leads received", "A lead qualified and later lost still counts."],
        ["Lead-to-customer", "Won leads ÷ leads received (received-date cohort)", "Cohort by received date, not conversion date."],
        ["Cost per customer", "Spend ÷ won leads", "Needs reliable attribution."],
        ["ROAS", "Won revenue ÷ spend", "Indicative until revenue tracking is complete."],
      ];
  return (
    <>
      <PageHeader title={t("analytics.title")} actions={<RangeFilter />} />
      <div className="grid gap-6 xl:grid-cols-[1.2fr_1fr] [&>*]:min-w-0">
        <Panel>
          <PanelHeader title={t("analytics.funnel")} hint={t("overview.flowHint")} />
          <div className="px-5 pb-5">
            <FunnelBars
              currency={adCur}
              spend={ads.spend}
              steps={[
                { label: t("kpi.leads"), value: f.leads },
                { label: t("team.contacted"), value: f.contacted },
                { label: t("team.qualified"), value: f.qualified },
                { label: t("status.APPOINTMENT"), value: f.appointment },
                { label: t("team.won"), value: f.won },
              ]}
            />
            <dl className="num mt-5 grid grid-cols-2 gap-4 sm:grid-cols-3 border-t border-line pt-4 text-[13px]">
              <div><dt className="text-mute">{t("kpi.revenue")}</dt><dd className="font-display text-lg font-semibold">{fmtMoney(f.revenue, cur, t.locale)}</dd></div>
              <div><dt className="text-mute">{t("kpi.roas")}</dt><dd className="font-display text-lg font-semibold">{roas({ ...ads, revenue: f.revenue })}</dd></div>
              <div><dt className="text-mute">{t("kpi.costPerCustomer")}</dt><dd className="font-display text-lg font-semibold">{fmtMoney(safeDiv(ads.spend, f.won), adCur, t.locale)}</dd></div>
            </dl>
            <p className="mt-3 text-xs text-mute">{t("analytics.roasCaveat")}</p>
          </div>
        </Panel>
        <Panel>
          <PanelHeader title={t("analytics.byPlatform")} />
          <table className="num w-full text-[13px]">
            <thead><tr className="border-y border-line bg-paper/60 text-xs text-mute"><th className="px-5 py-2 text-left font-medium">{t("common.platform")}</th><th className="px-3 py-2 text-right font-medium">{t("kpi.spend")}</th><th className="px-3 py-2 text-right font-medium">{t("kpi.leads")}</th><th className="px-3 py-2 text-right font-medium">{t("kpi.cpl")}</th><th className="px-3 py-2 text-right font-medium">{t("kpi.qualifiedRate")}</th><th className="px-5 py-2 text-right font-medium">{t("kpi.roas")}</th></tr></thead>
            <tbody>
              {split.map((x) => (
                <tr key={x.provider} className="border-b border-line/70 last:border-0">
                  <td className="px-5 py-3"><ProviderTag provider={x.provider} /></td>
                  <td className="px-3 py-3 text-right">{x.spendBy.length ? fmtSpend(x, t.locale) : "—"}</td>
                  <td className="px-3 py-3 text-right">{fmtNum(x.leads, t.locale)}</td>
                  <td className="px-3 py-3 text-right">{fmtMoney(safeDiv(x.spend, x.leads), x.currency ?? cur, t.locale)}</td>
                  <td className="px-3 py-3 text-right">{fmtPct(safeDiv(x.qualified, x.leads), t.locale)}</td>
                  <td className="px-5 py-3 text-right">{roas(x)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      </div>

      <Panel className="mt-6">
        <PanelHeader title={`${t("analytics.byCampaign")} · ${t("kpi.cpl")}`} />
        <div className="px-4 pb-4">
          {/* Costs in different currencies can't be ranked; the Campaigns page lists each one. */}
          {ads.currency ? <HBarChart
            data={camps.filter((c) => c.leads > 0).sort((a, b) => (safeDiv(a.spend, a.leads) ?? 0) - (safeDiv(b.spend, b.leads) ?? 0)).map((c, i) => ({ name: c.name, value: safeDiv(c.spend, c.leads) ?? 0, highlight: i === 0 }))}
            format="money" currency={adCur}
          /> : <p className="px-1 text-[13px] text-mute">{t("analytics.currencyCaveat")}</p>}
        </div>
      </Panel>

      <Panel className="mt-6 overflow-hidden">
        <PanelHeader title={t("analytics.cohort")} />
        <div className="overflow-x-auto" tabIndex={0}>
          <table className="num w-full min-w-[760px] text-[13px]">
            <thead><tr className="border-y border-line bg-paper/60 text-xs text-mute"><th className="px-5 py-2 text-left font-medium">{t("analytics.week")}</th><th className="px-3 py-2 text-right font-medium">{t("kpi.spend")}</th><th className="px-3 py-2 text-right font-medium">{t("kpi.leads")}</th><th className="px-3 py-2 text-right font-medium">{t("kpi.cpl")}</th><th className="px-3 py-2 text-right font-medium">{t("kpi.contactRate")}</th><th className="px-3 py-2 text-right font-medium">{t("kpi.qualifiedRate")}</th><th className="px-3 py-2 text-right font-medium">{t("kpi.conversionRate")}</th><th className="px-5 py-2 text-right font-medium">{t("kpi.revenue")}</th></tr></thead>
            <tbody>
              {cohorts.map((c) => {
                const n = toNum(c.n);
                const sp = ads.currency ? spendByWeek.get(c.week) ?? 0 : null;
                const heat = (v: number | null) => ({ background: v == null ? undefined : `rgba(0,85,166,${Math.min(0.28, v * 0.5).toFixed(3)})` });
                const cr = safeDiv(toNum(c.contacted), n), qr = safeDiv(toNum(c.qualified), n), wr = safeDiv(toNum(c.won), n);
                return (
                  <tr key={c.week} className="border-b border-line/70 last:border-0">
                    <td className="px-5 py-2.5">{new Date(c.week + "T12:00:00Z").toLocaleDateString(t.locale === "fr" ? "fr-FR" : "en-GB", { day: "numeric", month: "short" })}</td>
                    <td className="px-3 py-2.5 text-right">{fmtMoney(sp, adCur, t.locale)}</td>
                    <td className="px-3 py-2.5 text-right">{fmtNum(n, t.locale)}</td>
                    <td className="px-3 py-2.5 text-right">{fmtMoney(safeDiv(sp, n), adCur, t.locale)}</td>
                    <td className="px-3 py-2.5 text-right" style={heat(cr)}>{fmtPct(cr, t.locale)}</td>
                    <td className="px-3 py-2.5 text-right" style={heat(qr)}>{fmtPct(qr, t.locale)}</td>
                    <td className="px-3 py-2.5 text-right" style={heat(wr ? wr * 2 : wr)}>{fmtPct(wr, t.locale)}</td>
                    <td className="px-5 py-2.5 text-right">{fmtMoney(toNum(c.revenue), cur, t.locale)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel className="mt-6">
        <PanelHeader title={t("analytics.definitions")} />
        <dl className="grid gap-x-8 gap-y-4 px-5 pb-5 text-[13px] md:grid-cols-2">
          {defs.map(([k, d, c]) => (
            <div key={k}><dt className="font-medium">{k}</dt><dd className="text-ink-2">{d}</dd><dd className="text-xs text-mute">{c}</dd></div>
          ))}
        </dl>
        <p className="px-5 pb-5 text-xs text-mute">{t("analytics.currencyCaveat")}</p>
      </Panel>
    </>
  );
}
