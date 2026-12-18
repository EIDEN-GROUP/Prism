import { and, desc, eq, ne, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { adAccounts, integrationConnections, syncJobs } from "@/lib/db/schema";
import { requireSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { getT } from "@/lib/i18n/server";
import { canReadLeads } from "@/lib/composio";
import { composioMode, env } from "@/lib/env";
import { isSyncAlive } from "@/lib/sync/status";
import { PageHeader } from "@/components/ui/panel";
import { IntegrationsView } from "@/components/app/integrations-view";

export const metadata = { title: "Integrations" };
/** Imports started on this page keep running after the answer is sent. */
export const maxDuration = 300;

export default async function IntegrationsPage({ searchParams }: { searchParams: Promise<{ connected?: string; error?: string }> }) {
  const s = await requireSession("integrations.view");
  const t = await getT();
  const sp = await searchParams;
  const [conns, accounts, jobs, worker] = await Promise.all([
    db
      .select()
      .from(integrationConnections)
      .where(and(eq(integrationConnections.workspaceId, s.workspace.id), ne(integrationConnections.status, "REVOKED")))
      .orderBy(desc(integrationConnections.createdAt)),
    db.select().from(adAccounts).where(eq(adAccounts.workspaceId, s.workspace.id)).orderBy(sql`${adAccounts.amountSpent} desc nulls last`, adAccounts.name),
    db
      .select({ j: syncJobs, account: adAccounts.name, provider: adAccounts.provider, connProvider: integrationConnections.provider })
      .from(syncJobs)
      .leftJoin(adAccounts, eq(adAccounts.id, syncJobs.adAccountId))
      .leftJoin(integrationConnections, eq(integrationConnections.id, syncJobs.connectionId))
      .where(eq(syncJobs.workspaceId, s.workspace.id))
      .orderBy(desc(syncJobs.createdAt))
      .limit(40),
    isSyncAlive(),
  ]);
  return (
    <>
      <PageHeader title={t("integrations.title")} sub={t("integrations.lead")} />
      <IntegrationsView
        mode={composioMode()}
        workerAlive={worker}
        canManage={can(s.role, "integrations.manage")}
        sheet={{ connected: !!s.workspace.settings.inboxHash, lastAt: s.workspace.settings.inboxAt ?? null, url: new URL("/api/leads/inbound", env().APP_URL).href }}
        justConnected={sp.connected ?? null}
        error={sp.error ?? null}
        connections={conns.map((c) => ({
          id: c.id,
          provider: c.provider,
          status: c.status,
          label: c.label,
          lastSyncAt: c.lastSyncAt,
          lastVerifiedAt: c.lastVerifiedAt,
          lastError: c.lastError,
          leadsBlocked: !canReadLeads(c),
          createdAt: c.createdAt,
          accounts: accounts
            .filter((a) => a.connectionId === c.id)
            .map((a) => ({ id: a.id, name: a.name, externalId: a.externalId, currency: a.currency, selected: a.selected, paused: a.paused, lastSyncAt: a.lastSyncAt, spent: a.amountSpent == null ? null : Number(a.amountSpent) })),
        }))}
        jobs={jobs.map(({ j, account, provider, connProvider }) => ({
          id: j.id,
          kind: j.kind,
          status: j.status,
          rows: j.rowsUpserted,
          error: j.errorMessage,
          errorClass: j.errorClass,
          trigger: j.trigger,
          createdAt: j.createdAt,
          finishedAt: j.finishedAt,
          startedAt: j.startedAt,
          account,
          provider: provider ?? connProvider,
        }))}
      />
    </>
  );
}
