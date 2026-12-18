import { Megaphone } from "lucide-react";
import Link from "next/link";
import { requireSession } from "@/lib/auth/session";
import { getT } from "@/lib/i18n/server";
import { fmtMoney, fmtNum, fmtPct, fmtSpend } from "@/lib/format";
import { safeDiv } from "@/lib/utils";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { RangeFilter } from "@/components/app/filters";
import { ProviderTag } from "@/components/app/status";
import { campaignTable, parseRange, sumSpend } from "@/server/queries";

export const metadata = { title: "Campaigns" };

export default async function CampaignsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await requireSession("campaigns.view");
  const t = await getT();
  const r = parseRange(await searchParams);
  const rows = await campaignTable(s, r);
  const cur = s.workspace.currency;
  const tot = rows.reduce(
    (a, c) => ({ impressions: a.impressions + c.impressions, clicks: a.clicks + c.clicks, leads: a.leads + c.leads, platformLeads: a.platformLeads + c.platformLeads, qualified: a.qualified + c.qualified, won: a.won + c.won, revenue: a.revenue + c.revenue }),
    { impressions: 0, clicks: 0, leads: 0, platformLeads: 0, qualified: 0, won: 0, revenue: 0 },
  );
  const sum = sumSpend(rows, cur);
  const sumCur = sum.currency ?? cur;
  const th = "px-3 py-2.5 text-right font-medium whitespace-nowrap";
  return (
    <>
      <PageHeader title={t("campaigns.title")} sub={`${rows.length} ${t("nav.campaigns").toLowerCase()}`} actions={<RangeFilter />} />
      <Panel className="overflow-hidden">
        {rows.length === 0 ? (
          <EmptyState icon={<Megaphone className="size-6" />} title={t("campaigns.empty")} />
        ) : (
          <div className="overflow-x-auto" tabIndex={0}>
            <table className="w-full min-w-[1100px] text-[13px]">
              <thead>
                <tr className="border-b border-line bg-paper/60 text-xs text-mute">
                  <th className="px-5 py-2.5 text-left font-medium">{t("campaigns.name")}</th>
                  <th className={th}>{t("kpi.spend")}</th>
                  <th className={th}>{t("kpi.impressions")}</th>
                  <th className={th}>{t("kpi.ctr")}</th>
                  <th className={th}>{t("kpi.cpc")}</th>
                  <th className={th} title={t("kpi.platformLeads")}>{t("kpi.platformLeads")}</th>
                  <th className={th}>{t("kpi.crmLeads")}</th>
                  <th className={th}>{t("kpi.cpl")}</th>
                  <th className={th}>{t("kpi.qualifiedRate")}</th>
                  <th className={th}>{t("team.won")}</th>
                  <th className="px-5 py-2.5 text-right font-medium">{t("kpi.costPerCustomer")}</th>
                </tr>
              </thead>
              <tbody className="num">
                {rows.map((c) => {
                  const cc = c.currency ?? cur;
                  return (
                    <tr key={c.id} className="border-b border-line/70 hover:bg-paper/60">
                      <td className="max-w-[320px] px-5 py-3">
                        <Link href={`/campaigns/${c.id}?${new URLSearchParams({ range: r.key }).toString()}`} className="block truncate font-medium text-ink hover:text-azure">{c.name}</Link>
                        <span className="flex items-center gap-2 text-xs text-mute"><ProviderTag provider={c.provider} className="!text-xs !text-mute" /><span className="truncate">{c.account}</span></span>
                      </td>
                      <td className="px-3 py-3 text-right">{fmtMoney(c.spend, cc, t.locale)}</td>
                      <td className="px-3 py-3 text-right">{fmtNum(c.impressions, t.locale, true)}</td>
                      <td className="px-3 py-3 text-right">{fmtPct(safeDiv(c.clicks, c.impressions), t.locale, 2)}</td>
                      <td className="px-3 py-3 text-right">{fmtMoney(safeDiv(c.spend, c.clicks), cc, t.locale)}</td>
                      <td className="px-3 py-3 text-right text-mute">{fmtNum(c.platformLeads, t.locale)}</td>
                      <td className="px-3 py-3 text-right font-medium">{fmtNum(c.leads, t.locale)}</td>
                      <td className="px-3 py-3 text-right">{fmtMoney(safeDiv(c.spend, c.leads), cc, t.locale)}</td>
                      <td className="px-3 py-3 text-right">{fmtPct(safeDiv(c.qualified, c.leads), t.locale)}</td>
                      <td className="px-3 py-3 text-right">{fmtNum(c.won, t.locale)}</td>
                      <td className="px-5 py-3 text-right">{fmtMoney(safeDiv(c.spend, c.won), cc, t.locale)}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="num">
                <tr className="bg-paper/60 font-medium">
                  <td className="px-5 py-3">{t("common.all")}</td>
                  <td className="px-3 py-3 text-right">{fmtSpend(sum, t.locale)}</td>
                  <td className="px-3 py-3 text-right">{fmtNum(tot.impressions, t.locale, true)}</td>
                  <td className="px-3 py-3 text-right">{fmtPct(safeDiv(tot.clicks, tot.impressions), t.locale, 2)}</td>
                  <td className="px-3 py-3 text-right">{fmtMoney(safeDiv(sum.spend, tot.clicks), sumCur, t.locale)}</td>
                  <td className="px-3 py-3 text-right text-mute">{fmtNum(tot.platformLeads, t.locale)}</td>
                  <td className="px-3 py-3 text-right">{fmtNum(tot.leads, t.locale)}</td>
                  <td className="px-3 py-3 text-right">{fmtMoney(safeDiv(sum.spend, tot.leads), sumCur, t.locale)}</td>
                  <td className="px-3 py-3 text-right">{fmtPct(safeDiv(tot.qualified, tot.leads), t.locale)}</td>
                  <td className="px-3 py-3 text-right">{fmtNum(tot.won, t.locale)}</td>
                  <td className="px-5 py-3 text-right">{fmtMoney(safeDiv(sum.spend, tot.won), sumCur, t.locale)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </Panel>
      <p className="mt-3 text-xs text-mute">{t("analytics.currencyCaveat")}</p>
    </>
  );
}
