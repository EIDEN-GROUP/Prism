import { and, eq, gte, lte, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { calls, leads, tasks } from "@/lib/db/schema";
import { requireSession } from "@/lib/auth/session";
import { getT } from "@/lib/i18n/server";
import { fmtDuration, fmtMoney, fmtNum, fmtPct } from "@/lib/format";
import { safeDiv, toNum } from "@/lib/utils";
import { PageHeader, Panel, PanelHeader } from "@/components/ui/panel";
import { Avatar } from "@/components/ui/misc";
import { RangeFilter } from "@/components/app/filters";
import { HBarChart } from "@/components/app/charts";
import { listMembers } from "@/server/members";
import { parseRange } from "@/server/queries";
import type { DictKey } from "@/lib/i18n/dict";

export const metadata = { title: "Team" };

export default async function TeamPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await requireSession("team.view");
  const t = await getT();
  const r = parseRange(await searchParams);
  const from = new Date(r.from + "T00:00:00Z");
  const to = new Date(r.to + "T23:59:59Z");
  const [members, leadStats, callStats, taskStats] = await Promise.all([
    listMembers(s.workspace.id),
    db
      .select({
        ownerId: leads.ownerId,
        assigned: sql<string>`count(*)`,
        contacted: sql<string>`count(*) filter (where first_contacted_at is not null)`,
        qualified: sql<string>`count(*) filter (where qualified_at is not null)`,
        won: sql<string>`count(*) filter (where status='WON')`,
        revenue: sql<string>`coalesce(sum(deal_value) filter (where status='WON'),0)`,
        response: sql<string | null>`percentile_cont(0.5) within group (order by extract(epoch from (first_contacted_at - submitted_at))/60) filter (where first_contacted_at is not null)`,
      })
      .from(leads)
      .where(and(eq(leads.workspaceId, s.workspace.id), sql`merged_into_id is null`, gte(leads.submittedAt, from), lte(leads.submittedAt, to)))
      .groupBy(leads.ownerId),
    db
      .select({ userId: calls.userId, n: sql<string>`count(*)`, answered: sql<string>`count(*) filter (where outcome='ANSWERED')` })
      .from(calls)
      .where(and(eq(calls.workspaceId, s.workspace.id), gte(calls.startedAt, from), lte(calls.startedAt, to)))
      .groupBy(calls.userId),
    db
      .select({ userId: tasks.assigneeId, open: sql<string>`count(*)`, overdue: sql<string>`count(*) filter (where due_at < now())` })
      .from(tasks)
      .where(and(eq(tasks.workspaceId, s.workspace.id), eq(tasks.done, false)))
      .groupBy(tasks.assigneeId),
  ]);
  const rows = members
    .map((m) => {
      const l = leadStats.find((x) => x.ownerId === m.id);
      const c = callStats.find((x) => x.userId === m.id);
      const tk = taskStats.find((x) => x.userId === m.id);
      return {
        ...m,
        assigned: toNum(l?.assigned),
        contacted: toNum(l?.contacted),
        qualified: toNum(l?.qualified),
        won: toNum(l?.won),
        revenue: toNum(l?.revenue),
        response: l?.response != null ? toNum(l.response) : null,
        calls: toNum(c?.n),
        open: toNum(tk?.open),
        overdue: toNum(tk?.overdue),
      };
    })
    .filter((x) => x.assigned > 0 || x.calls > 0 || x.role === "AGENT")
    .sort((a, b) => b.won - a.won || b.assigned - a.assigned);
  const unassigned = toNum(leadStats.find((x) => x.ownerId === null)?.assigned);
  const th = "px-3 py-2.5 text-right font-medium whitespace-nowrap";
  return (
    <>
      <PageHeader title={t("team.title")} actions={<RangeFilter showPlatform={false} />} />
      <Panel className="overflow-hidden">
        <div className="overflow-x-auto" tabIndex={0}>
          <table className="num w-full min-w-[980px] text-[13px]">
            <thead>
              <tr className="border-b border-line bg-paper/60 text-xs text-mute">
                <th className="px-5 py-2.5 text-left font-medium">{t("team.member")}</th>
                <th className={th}>{t("team.assigned")}</th>
                <th className={th}>{t("team.attempts")}</th>
                <th className={th}>{t("kpi.contactRate")}</th>
                <th className={th}>{t("team.response")}</th>
                <th className={th}>{t("kpi.qualifiedRate")}</th>
                <th className={th}>{t("team.won")}</th>
                <th className={th}>{t("kpi.conversionRate")}</th>
                <th className={th}>{t("kpi.revenue")}</th>
                <th className="px-5 py-2.5 text-right font-medium">{t("activities.overdue")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((m) => (
                <tr key={m.id} className="border-b border-line/70 last:border-0">
                  <td className="px-5 py-3">
                    <span className="flex items-center gap-2.5"><Avatar name={m.name} size={28} /><span><span className="block whitespace-nowrap font-medium">{m.name}</span><span className="block text-xs text-mute">{t(`role.${m.role}` as DictKey)}</span></span></span>
                  </td>
                  <td className="px-3 py-3 text-right">{fmtNum(m.assigned, t.locale)}</td>
                  <td className="px-3 py-3 text-right">{fmtNum(m.calls, t.locale)}</td>
                  <td className="px-3 py-3 text-right">{fmtPct(safeDiv(m.contacted, m.assigned), t.locale)}</td>
                  <td className="px-3 py-3 text-right">{fmtDuration(m.response, t.locale)}</td>
                  <td className="px-3 py-3 text-right">{fmtPct(safeDiv(m.qualified, m.assigned), t.locale)}</td>
                  <td className="px-3 py-3 text-right font-medium">{fmtNum(m.won, t.locale)}</td>
                  <td className="px-3 py-3 text-right">{fmtPct(safeDiv(m.won, m.assigned), t.locale)}</td>
                  <td className="px-3 py-3 text-right">{fmtMoney(m.revenue, s.workspace.currency, t.locale)}</td>
                  <td className={"px-5 py-3 text-right " + (m.overdue ? "font-medium text-red" : "text-mute")}>{m.overdue}</td>
                </tr>
              ))}
              {unassigned > 0 && (
                <tr className="bg-paper/50 text-mute"><td className="px-5 py-3">{t("common.unassigned")}</td><td className="px-3 py-3 text-right">{unassigned}</td><td colSpan={8} /></tr>
              )}
            </tbody>
          </table>
        </div>
      </Panel>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Panel>
          <PanelHeader title={t("kpi.conversionRate")} />
          <div className="px-4 pb-4"><HBarChart data={rows.filter((x) => x.assigned).map((x) => ({ name: x.name, value: safeDiv(x.won, x.assigned) ?? 0 }))} format="pct" /></div>
        </Panel>
        <Panel>
          <PanelHeader title={t("team.response")} />
          <div className="px-4 pb-4"><HBarChart color="#0b6f8a" data={rows.filter((x) => x.response != null).map((x) => ({ name: x.name, value: x.response ?? 0 }))} format="duration" /></div>
        </Panel>
      </div>
    </>
  );
}
