import { and, desc, eq, ne } from "drizzle-orm";
import { db } from "@/lib/db";
import { adAccounts, integrationConnections, syncJobs } from "@/lib/db/schema";
import { requireSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { getT } from "@/lib/i18n/server";
import { composioMode } from "@/lib/env";
import { isWorkerAlive } from "@/lib/sync/bull";
import { PageHeader } from "@/components/ui/panel";
import { IntegrationsView } from "@/components/app/integrations-view";

export const metadata = { title: "Integrations" };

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
    db.select().from(adAccounts).where(eq(adAccounts.workspaceId, s.workspace.id)).orderBy(adAccounts.name),
    db
      .select({ j: syncJobs, account: adAccounts.name, provider: adAccounts.provider, connProvider: integrationConnections.provider })
      .from(syncJobs)
      .leftJoin(adAccounts, eq(adAccounts.id, syncJobs.adAccountId))
      .leftJoin(integrationConnections, eq(integrationConnections.id, syncJobs.connectionId))
      .where(eq(syncJobs.workspaceId, s.workspace.id))
      .orderBy(desc(syncJobs.createdAt))
      .limit(40),
    isWorkerAlive(),
  ]);
  return (
    <>
      <PageHeader title={t("integrations.title")} sub={t("integrations.lead")} />
      <IntegrationsView
        mode={composioMode()}
        workerAlive={worker}
        canManage={can(s.role, "integrations.manage")}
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
          createdAt: c.createdAt,
          accounts: accounts
            .filter((a) => a.connectionId === c.id)
            .map((a) => ({ id: a.id, name: a.name, externalId: a.externalId, currency: a.currency, selected: a.selected, paused: a.paused, lastSyncAt: a.lastSyncAt })),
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
