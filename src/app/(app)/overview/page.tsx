import { and, asc, count, desc, eq, lt } from "drizzle-orm";
import { AlertTriangle, ArrowUpRight, CalendarClock, CheckCircle2, Clock4, TrendingDown, TrendingUp } from "lucide-react";
import Link from "next/link";
import { db } from "@/lib/db";
import { integrationConnections, leads, tasks } from "@/lib/db/schema";
import { requireSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { getT } from "@/lib/i18n/server";
import { fmtDuration, fmtMoney, fmtNum, fmtPct, fmtDay, fmtRelative, fmtSpend } from "@/lib/format";
import { cn, safeDiv } from "@/lib/utils";
import { PageHeader, Panel, PanelHeader } from "@/components/ui/panel";
import { buttonVariants } from "@/components/ui/button";
import { RangeFilter } from "@/components/app/filters";
import { Kpi, KpiRow } from "@/components/app/kpi";
import { FoldArt } from "@/components/brand/fold-art";
import { bucket, DotMatrix } from "@/components/app/overview/dot-matrix";
import { FunnelChart } from "@/components/app/overview/funnel-card";
import { InsightCard, type Insight } from "@/components/app/overview/insight-card";
import { StepChart } from "@/components/app/overview/step-chart";
import { ProviderTag } from "@/components/app/status";
import { providerColor } from "@/lib/providers";
import { adTotals, campaignTable, dailyTrend, funnel, leadScope, minutesAgo, parseRange, pctChange, platformSplit, previous } from "@/server/queries";
import type { DictKey } from "@/lib/i18n/dict";

export const metadata = { title: "Overview" };

export default async function OverviewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requireSession();
  const t = await getT();
  const sp = await searchParams;
  const r = parseRange(sp);
  const p = previous(r);
  const cur = s.workspace.currency;
  const showAds = can(s.role, "campaigns.view");

  const pastSla = and(leadScope(s), eq(leads.status, "NEW"), lt(leads.submittedAt, minutesAgo(s.workspace.settings.slaMinutes)));
  const [ads, adsPrev, f, fPrev, trend, split, camps, overdue, breached, [late], conns] = await Promise.all([
    adTotals(s, r),
    adTotals(s, p),
    funnel(s, r),
    funnel(s, p),
    dailyTrend(s, r),
    platformSplit(s, r),
    showAds ? campaignTable(s, r) : Promise.resolve([]),
    db
      .select({ id: tasks.id, title: tasks.title, dueAt: tasks.dueAt, leadId: tasks.leadId, leadName: leads.fullName })
      .from(tasks)
      .leftJoin(leads, eq(leads.id, tasks.leadId))
      .where(
        and(
          eq(tasks.workspaceId, s.workspace.id),
          eq(tasks.done, false),
          lt(tasks.dueAt, new Date()),
          can(s.role, "leads.viewAll") ? undefined : eq(tasks.assigneeId, s.user.id),
        ),
      )
      .orderBy(asc(tasks.dueAt))
      .limit(4),
    db
      .select({ id: leads.id, name: leads.fullName, submittedAt: leads.submittedAt, interest: leads.productInterest })
      .from(leads)
      .where(pastSla)
      .orderBy(desc(leads.submittedAt))
      .limit(4),
    db.select({ n: count() }).from(leads).where(pastSla),
    can(s.role, "integrations.view")
      ? db.select().from(integrationConnections).where(eq(integrationConnections.workspaceId, s.workspace.id))
      : Promise.resolve([]),
  ]);

  const adCur = ads.currency ?? cur;
  const prevSpend = adsPrev.currency === ads.currency ? adsPrev.spend : null;
  const cplPrev = safeDiv(prevSpend, fPrev.leads);
  const deltaLabel = t("kpi.vsPrev");
  const money = (v: number | null) => (v == null ? null : fmtMoney(v, adCur, t.locale));

  /** The ad platform counts leads that Prism doesn't have: its figures beat a row of zeros. */
  const byPlatform = showAds && f.leads === 0 && ads.platformLeads > 0;
  const leadCount = (c: { leads: number; platformLeads: number }) => (byPlatform ? c.platformLeads : c.leads);
  const waiting = late?.n ?? 0;
  const min = s.workspace.settings.slaMinutes;
  const best = camps
    .filter((c) => c.won > 0 && c.spend > 0 && (c.currency ?? cur) === adCur)
    .sort((a, b) => a.spend / a.won - b.spend / b.won)[0];
  const insights: Insight[] = [
    waiting
      ? { value: fmtNum(waiting, t.locale), title: t("insights.waitingTitle", { min }), body: t("insights.waitingBody"), href: "/leads?status=NEW" }
      : { value: "0", title: t("insights.clearTitle"), body: t("insights.clearBody", { min }), href: "/leads" },
    ...(best ? [{ value: fmtMoney(best.spend / best.won, best.currency ?? cur, t.locale), title: t("insights.campaignTitle", { name: best.name }), body: t("insights.campaignBody", { won: best.won, leads: best.leads }), href: `/campaigns/${best.id}` }] : []),
    ...(f.leads
      ? [{ value: fmtPct(f.contacted / f.leads, t.locale, 0), title: t("insights.contactTitle"), body: f.responseMin != null ? t("insights.contactBody", { time: fmtDuration(f.responseMin, t.locale) }) : t("insights.contactNone"), href: can(s.role, "analytics.view") ? "/analytics" : "/leads" }]
      : []),
  ];

  const header = (
    <PageHeader
      title={t("overview.title")}
      sub={
        <>
          {t("overview.greeting", { name: s.user.name.split(" ")[0]! })}{" "}
          {ads.fetchedAt && showAds ? t("common.freshness", { time: fmtRelative(ads.fetchedAt, t.locale) }) : null}
        </>
      }
      actions={<RangeFilter />}
    />
  );

  if (f.leads === 0 && ads.spend === 0 && camps.length === 0 && conns.every((c) => c.status !== "ACTIVE")) {
    return (
      <>
        {header}
        <Welcome canConnect={can(s.role, "integrations.manage")} t={t} />
      </>
    );
  }

  return (
    <>
      {header}
      <div className="grid gap-4 xl:grid-cols-12">
        {byPlatform ? (
        <Panel className="flex flex-col justify-center px-6 py-10 sm:px-10 xl:col-span-8">
          <p className="num font-display text-[64px] font-medium leading-none tracking-[-0.045em] sm:text-[88px]">{fmtNum(ads.platformLeads, t.locale)}</p>
          <h2 className="mt-5 max-w-[26ch] text-balance text-2xl font-semibold leading-snug">{t("overview.gapTitle")}</h2>
          <p className="mt-2 max-w-[58ch] text-[15px] text-ink-2">{t("overview.gapBody")}</p>
          <div className="mt-7 flex flex-wrap gap-2">
            {can(s.role, "leads.assign") && <Link href="/leads?import=1" className={buttonVariants({ variant: "primary", size: "lg" })}>{t("overview.gapImport")}</Link>}
            {can(s.role, "integrations.manage") && <Link href="/integrations#sheet" className={buttonVariants({ size: "lg" })}>{t("overview.gapAuto")}</Link>}
          </div>
        </Panel>
        ) : (
        <Panel className="flex flex-col justify-between xl:col-span-8">
          <PanelHeader title={t("funnel.title")} hint={t("overview.flowHint")} />
          <FunnelChart
            stages={[
              { key: "kpi.leads", value: f.leads, cost: showAds ? money(safeDiv(ads.spend, f.leads)) : null },
              { key: "team.contacted", value: f.contacted, before: "NEW" },
              { key: "team.qualified", value: f.qualified, cost: showAds ? money(safeDiv(ads.spend, f.qualified)) : null, before: "CONTACTING" },
              { key: "status.APPOINTMENT", value: f.appointment, before: "QUALIFIED" },
              { key: "team.won", value: f.won, cost: showAds ? money(safeDiv(ads.spend, f.won)) : null, before: "APPOINTMENT" },
            ]}
          />
        </Panel>
        )}

        {showAds ? (
          <Panel className="flex flex-col xl:col-span-4">
            <PanelHeader title={t("overview.spend")} action={<CardLink href="/campaigns" label={t("nav.campaigns")} />} />
            <div className="flex flex-1 flex-col px-6 pb-6">
              <div className="flex flex-wrap items-center gap-3 border-b border-line-2/70 pb-6 pt-2">
                <span className={cn("num animate-rise font-display font-medium leading-none tracking-[-0.045em]", ads.spendBy.length > 1 ? "text-[30px]" : "text-[46px] 2xl:text-[56px]")}>{fmtSpend(ads, t.locale)}</span>
                <Delta value={pctChange(ads.spend, prevSpend)} label={deltaLabel} />
              </div>
              <ul className="flex flex-1 flex-col justify-evenly gap-5 py-5">
                {split.filter((x) => x.spendBy.length > 0 || x.leads > 0).slice(0, 3).map((x, i) => {
                  const share = ads.spend ? (x.spend ?? 0) / ads.spend : safeDiv(x.leads, f.leads) ?? 0;
                  return (
                    <li key={x.provider}>
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-[15px] text-ink-2">{t(`provider.${x.provider}` as DictKey)}</span>
                        <span className="num text-[15px] font-medium">{x.spendBy.length ? fmtSpend(x, t.locale) : `${fmtNum(x.leads, t.locale)} ${t("kpi.leads").toLowerCase()}`}</span>
                      </div>
                      <div className="mt-2 h-4 overflow-hidden rounded-full bg-white p-0.5 shadow-[inset_0_0_0_1px_var(--color-line)]">
                        <div className="h-full origin-left animate-grow-x rounded-full hatch" style={{ width: `${Math.max(2, share * 100)}%`, backgroundColor: providerColor[x.provider], animationDelay: `${200 + i * 120}ms` }} />
                      </div>
                    </li>
                  );
                })}
              </ul>
              <dl className="num grid grid-cols-2 gap-3">
                {([["overview.perLead", safeDiv(ads.spend, byPlatform ? ads.platformLeads : f.leads), byPlatform ? null : cplPrev], ["overview.perCustomer", safeDiv(ads.spend, f.won), safeDiv(prevSpend, fPrev.won)]] as const).map(([k, v, before]) => (
                  <div key={k} className="rounded-lg bg-paper px-4 py-3">
                    <dt className="text-[13px] text-mute">{t(k)}</dt>
                    <dd className="mt-0.5 flex flex-wrap items-center justify-between gap-x-2 font-display text-xl font-semibold tracking-tight">{fmtMoney(v, adCur, t.locale)}<Delta value={pctChange(v, before)} goodWhenUp={false} label={deltaLabel} bare /></dd>
                  </div>
                ))}
              </dl>
              {byPlatform && <p className="mt-3 text-xs text-mute">{t("overview.byPlatform")}</p>}
            </div>
          </Panel>
        ) : (
          <div className="xl:col-span-4">{attention()}</div>
        )}
      </div>

      <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-12">
        <Panel className="flex flex-col xl:col-span-3 xl:row-span-2">
          {showAds && ads.currency ? (
            <><PanelHeader title={t("overview.dailySpend")} /><StepChart label={t("overview.dailySpend")} currency={adCur} data={trend.map((d) => ({ date: d.date, value: d.meta + d.google }))} /></>
          ) : (
            <><PanelHeader title={t("overview.dailyLeads")} /><StepChart label={t("overview.dailyLeads")} data={trend.map((d) => ({ date: d.date, value: d.leads }))} /></>
          )}
        </Panel>
        <CountCard title={t("kpi.leads")} href="/leads" total={f.leads} before={fPrev.leads} series={trend.map((d) => ({ date: d.date, value: d.leads }))} tone="azure" t={t} />
        <div className="md:order-last xl:order-none xl:col-span-4 xl:row-span-2 [&>*]:h-full"><InsightCard items={insights} /></div>
        <CountCard title={t("overview.customers")} href="/leads?status=WON" total={f.won} before={fPrev.won} series={trend.map((d) => ({ date: d.date, value: d.won }))} tone="lime" t={t} />
      </div>

      <KpiRow className="mt-4">
        {showAds && <Kpi label={t("kpi.ctr")} value={fmtPct(safeDiv(ads.clicks, ads.impressions), t.locale, 2)} delta={pctChange(safeDiv(ads.clicks, ads.impressions), safeDiv(adsPrev.clicks, adsPrev.impressions))} deltaLabel={deltaLabel} />}
        <Kpi label={t("kpi.contactRate")} value={fmtPct(safeDiv(f.contacted, f.leads), t.locale)} delta={pctChange(safeDiv(f.contacted, f.leads), safeDiv(fPrev.contacted, fPrev.leads))} deltaLabel={deltaLabel} />
        <Kpi label={t("kpi.responseTime")} value={fmtDuration(f.responseMin, t.locale)} delta={pctChange(f.responseMin, fPrev.responseMin)} goodWhenUp={false} deltaLabel={deltaLabel} />
        <Kpi label={t("kpi.conversionRate")} value={fmtPct(safeDiv(f.won, f.leads), t.locale)} delta={pctChange(safeDiv(f.won, f.leads), safeDiv(fPrev.won, fPrev.leads))} deltaLabel={deltaLabel} />
        <Kpi label={t("kpi.revenue")} value={fmtMoney(f.revenue, cur, t.locale, true)} delta={pctChange(f.revenue, fPrev.revenue)} deltaLabel={deltaLabel} />
      </KpiRow>

      {showAds && (
        <div className="mt-4 grid items-start gap-4 xl:grid-cols-12">
          <Panel className="overflow-hidden xl:col-span-8">
            <PanelHeader
              title={t("overview.topCampaigns")}
              action={<CardLink href="/campaigns" label={t("nav.campaigns")} />}
            />
            <div className="overflow-x-auto" tabIndex={0}>
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="border-y border-line bg-paper/60 text-left text-xs text-mute">
                    <th className="px-5 py-2 font-medium">{t("campaigns.name")}</th>
                    <th className="px-3 py-2 text-right font-medium">{t("kpi.spend")}</th>
                    <th className="px-3 py-2 text-right font-medium">{t("kpi.leads")}</th>
                    <th className="px-3 py-2 text-right font-medium">{t("kpi.cpl")}</th>
                    <th className="px-5 py-2 text-right font-medium">{t("team.won")}</th>
                  </tr>
                </thead>
                <tbody>
                  {[...camps].sort((a, b) => leadCount(b) - leadCount(a)).slice(0, 6).map((c) => (
                    <tr key={c.id} className="border-b border-line/70 last:border-0 hover:bg-paper/50">
                      <td className="max-w-[280px] px-5 py-2.5">
                        <Link href={`/campaigns/${c.id}`} className="block truncate font-medium text-ink hover:text-azure">{c.name}</Link>
                        <ProviderTag provider={c.provider} className="!text-xs !text-mute" />
                      </td>
                      <td className="px-3 py-2.5 text-right">{fmtMoney(c.spend, c.currency ?? cur, t.locale)}</td>
                      <td className="px-3 py-2.5 text-right">{fmtNum(leadCount(c), t.locale)}</td>
                      <td className="px-3 py-2.5 text-right">{fmtMoney(safeDiv(c.spend, leadCount(c)), c.currency ?? cur, t.locale)}</td>
                      <td className="px-5 py-2.5 text-right">{fmtNum(c.won, t.locale)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
          <div className="space-y-4 xl:col-span-4">
            {attention()}
          {conns.length > 0 && (
            <Panel>
              <PanelHeader title={t("overview.syncHealth")} action={<CardLink href="/integrations" label={t("nav.integrations")} />} />
              <ul className="px-5 pb-4">
                {conns.map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-3 border-t border-line/70 py-2.5 first:border-0">
                    <ProviderTag provider={c.provider} />
                    <span className="flex items-center gap-1.5 text-xs">
                      {c.status === "ACTIVE" ? <CheckCircle2 className="size-3.5 text-green" /> : <AlertTriangle className="size-3.5 text-red" />}
                      <span className={c.status === "ACTIVE" ? "text-mute" : "text-red"}>
                        {c.status === "ACTIVE" ? (c.lastSyncAt ? fmtRelative(c.lastSyncAt, t.locale) : t("common.neverSynced")) : t(`integrations.status.${c.status}` as DictKey)}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
          </div>
        </div>
      )}
    </>
  );

  function attention() {
    return (
          <Panel>
            <PanelHeader title={t("overview.myQueue")} />
            <div className="px-5 pb-4">
              <h3 className="mb-2 flex items-center gap-1.5 text-xs font-medium text-mute"><Clock4 className="size-3.5" />{t("overview.uncontacted")}</h3>
              {breached.length === 0 ? (
                <p className="mb-4 flex items-center gap-1.5 text-[13px] text-green"><CheckCircle2 className="size-4" />{t("activities.empty")}</p>
              ) : (
                <ul className="mb-4 divide-y divide-line/70">
                  {breached.map((l) => (
                    <li key={l.id}>
                      <Link href={`/leads/${l.id}`} className="flex items-center justify-between gap-3 py-2 hover:text-azure">
                        <span className="min-w-0"><span className="block truncate text-[13px] font-medium">{l.name || "—"}</span><span className="block truncate text-xs text-mute">{l.interest}</span></span>
                        <span className="shrink-0 text-xs text-red">{fmtRelative(l.submittedAt, t.locale)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              <h3 className="mb-2 flex items-center gap-1.5 text-xs font-medium text-mute"><CalendarClock className="size-3.5" />{t("overview.overdue")}</h3>
              {overdue.length === 0 ? (
                <p className="flex items-center gap-1.5 text-[13px] text-green"><CheckCircle2 className="size-4" />{t("activities.empty")}</p>
              ) : (
                <ul className="divide-y divide-line/70">
                  {overdue.map((x) => (
                    <li key={x.id}>
                      <Link href={x.leadId ? `/leads/${x.leadId}` : "/activities"} className="flex items-center justify-between gap-3 py-2 hover:text-azure">
                        <span className="min-w-0"><span className="block truncate text-[13px] font-medium">{x.title}</span><span className="block truncate text-xs text-mute">{x.leadName}</span></span>
                        <span className="shrink-0 text-xs text-red">{fmtRelative(x.dueAt, t.locale)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Panel>
    );
  }
}

type T = Awaited<ReturnType<typeof getT>>;

function CardLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} aria-label={label} title={label} className="-mr-1 -mt-1 flex size-11 shrink-0 items-center justify-center rounded-full text-ink ring-1 ring-line-2/70 transition-colors hover:bg-azure hover:text-white hover:ring-azure">
      <ArrowUpRight className="size-[18px]" />
    </Link>
  );
}

function Delta({ value, label, goodWhenUp, bare }: { value: number | null; label: string; goodWhenUp?: boolean; bare?: boolean }) {
  if (value == null || Math.abs(value) < 0.0005) return null;
  const up = value > 0;
  const Icon = up ? TrendingUp : TrendingDown;
  return (
    <span title={label} className={cn("num inline-flex items-center gap-1 text-[13px] font-medium", !bare && "animate-pop rounded-full bg-white px-3 py-1.5 shadow-rest", goodWhenUp == null ? "text-ink-2" : up === goodWhenUp ? "text-green" : "text-red")}>
      <Icon className="size-3.5" aria-hidden />
      {up ? "+" : "−"}{Math.abs(value * 100).toFixed(0)}%
      <span className="sr-only"> {label}</span>
    </span>
  );
}

function CountCard({ title, href, total, before, series, tone, t }: { title: string; href: string; total: number; before: number; series: { date: string; value: number }[]; tone: "azure" | "lime"; t: T }) {
  const runs = bucket(series);
  const peak = runs.reduce((a, b) => (b.value > a.value ? b : a));
  const diff = total - before;
  const when = peak.from === peak.to ? fmtDay(peak.from, t.locale) : `${fmtDay(peak.from, t.locale)} – ${fmtDay(peak.to, t.locale)}`;
  return (
    <Panel className="flex flex-col xl:col-span-5">
      <PanelHeader title={title} action={<CardLink href={href} label={title} />} />
      <div className="mt-auto flex flex-wrap items-end justify-between gap-x-6 gap-y-4 px-6 pb-6">
        <span className="num animate-rise font-display text-[52px] font-medium leading-none tracking-[-0.045em]">{fmtNum(total, t.locale)}</span>
        <div className="flex flex-col items-center gap-3">
          {peak.value > 0 && <span className="num animate-rise rounded-full bg-white px-3 py-1.5 text-[12px] font-medium shadow-rest [animation-delay:350ms]">{t("overview.best", { when })}</span>}
          <DotMatrix values={runs.map((x) => x.value)} tone={tone} />
        </div>
        <span className="text-right">
          <span className="block text-[13px] text-mute">{t("kpi.vsPrev")}</span>
          <span className="num font-display text-xl font-semibold">{diff > 0 ? "+" : diff < 0 ? "−" : ""}{fmtNum(Math.abs(diff), t.locale)}</span>
        </span>
      </div>
    </Panel>
  );
}

function Welcome({ canConnect, t }: { canConnect: boolean; t: T }) {
  return (
    <section className="relative isolate overflow-hidden rounded-xl bg-azure px-7 py-12 text-white shadow-card sm:px-12 sm:py-16">
      <FoldArt className="absolute -right-16 -top-24 -z-10 h-[170%] w-auto max-md:opacity-25" />
      <h2 className="max-w-xl text-balance text-3xl font-bold leading-tight sm:text-[40px]">{t("welcome.title")}</h2>
      <p className="mt-4 max-w-md text-base text-white/85">{t("welcome.body")}</p>
      <ol className="mt-8 max-w-sm space-y-3">
        {(["welcome.s1", "welcome.s2", "welcome.s3"] as const).map((k, i) => (
          <li key={k} className="flex animate-rise items-center gap-3 text-[15px]" style={{ animationDelay: `${300 + i * 110}ms` }}>
            <span className="num flex size-8 shrink-0 items-center justify-center rounded-full bg-white/15 font-semibold ring-1 ring-white/25">{i + 1}</span>
            {t(k)}
          </li>
        ))}
      </ol>
      {canConnect ? <Link href="/integrations" className={cn(buttonVariants({ variant: "lime", size: "lg" }), "mt-9")}>{t("overview.connect")}</Link> : <p className="mt-9 text-[15px] font-medium">{t("welcome.ask")}</p>}
    </section>
  );
}
