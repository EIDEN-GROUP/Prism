import { and, asc, eq, gte, inArray, isNull, lt, notInArray, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  activities,
  adAccounts,
  adGroups,
  ads,
  calls,
  campaignMetricDaily,
  campaigns,
  integrationConnections,
  leadAnswers,
  leadForms,
  leads,
  notes,
  notifications,
  rateLimits,
  sessions,
  syncCursors,
  syncJobs,
  tasks,
  webhookEvents,
  workspaces,
} from "@/lib/db/schema";
import { adapter, ProviderError, type ConnRef } from "@/lib/composio";
import { ingestLead, notify, notifyRoles } from "@/lib/leads/core";

const isoDate = (d: Date) => d.toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86400_000);

export type SyncKind = (typeof syncJobs.$inferSelect)["kind"];

export async function createSyncJob(input: {
  workspaceId: string;
  connectionId: string;
  adAccountId?: string | null;
  kind: SyncKind;
  rangeStart?: string | null;
  rangeEnd?: string | null;
  trigger?: string;
  idempotencyKey?: string;
}) {
  const key = input.idempotencyKey ?? `${input.kind}:${input.adAccountId ?? input.connectionId}:${crypto.randomUUID()}`;
  const [row] = await db
    .insert(syncJobs)
    .values({
      workspaceId: input.workspaceId,
      connectionId: input.connectionId,
      adAccountId: input.adAccountId ?? null,
      kind: input.kind,
      rangeStart: input.rangeStart ?? null,
      rangeEnd: input.rangeEnd ?? null,
      trigger: input.trigger ?? "manual",
      idempotencyKey: key,
    })
    .onConflictDoNothing()
    .returning();
  return row ?? null; // null => an identical job already exists for this window
}

async function loadContext(jobId: string) {
  const [job] = await db.select().from(syncJobs).where(eq(syncJobs.id, jobId));
  if (!job) throw new Error(`sync job ${jobId} not found`);
  const [conn] = job.connectionId
    ? await db.select().from(integrationConnections).where(eq(integrationConnections.id, job.connectionId))
    : [];
  const [account] = job.adAccountId ? await db.select().from(adAccounts).where(eq(adAccounts.id, job.adAccountId)) : [];
  const [ws] = await db.select().from(workspaces).where(eq(workspaces.id, job.workspaceId));
  return { job, conn, account, ws: ws! };
}

const ref = (c: typeof integrationConnections.$inferSelect): ConnRef => ({
  provider: c.provider,
  composioUserId: c.composioUserId,
  connectedAccountId: c.composioConnectedAccountId!,
});

async function setCursor(workspaceId: string, adAccountId: string, objectType: string, cursor: string) {
  await db
    .insert(syncCursors)
    .values({ workspaceId, adAccountId, objectType, cursor })
    .onConflictDoUpdate({ target: [syncCursors.adAccountId, syncCursors.objectType], set: { cursor, updatedAt: new Date() } });
}
async function getCursor(adAccountId: string, objectType: string) {
  const [c] = await db
    .select()
    .from(syncCursors)
    .where(and(eq(syncCursors.adAccountId, adAccountId), eq(syncCursors.objectType, objectType)));
  return c?.cursor ?? null;
}

/* ------------------------------------------------------------- job kinds */

async function runDiscover(conn: typeof integrationConnections.$inferSelect) {
  const a = await adapter();
  const accounts = await a.listAdAccounts(ref(conn));
  for (const acc of accounts) {
    await db
      .insert(adAccounts)
      .values({
        workspaceId: conn.workspaceId,
        connectionId: conn.id,
        provider: conn.provider,
        externalId: acc.externalId,
        name: acc.name,
        currency: acc.currency ?? null,
        timezone: acc.timezone ?? null,
      })
      .onConflictDoUpdate({
        target: [adAccounts.workspaceId, adAccounts.provider, adAccounts.externalId],
        // Reconnecting re-attaches existing accounts instead of duplicating them.
        set: { connectionId: conn.id, name: acc.name, currency: acc.currency ?? null, timezone: acc.timezone ?? null },
      });
  }
  return accounts.length;
}

async function runHealth(conn: typeof integrationConnections.$inferSelect) {
  const a = await adapter();
  const s = await a.getConnectionStatus(conn.composioConnectedAccountId!);
  const status = s.status === "ACTIVE" ? (conn.status === "PAUSED" ? "PAUSED" : "ACTIVE") : s.status === "PENDING" ? "PENDING" : "REAUTH_REQUIRED";
  await db
    .update(integrationConnections)
    .set({ status, lastVerifiedAt: new Date(), lastError: s.reason ?? null })
    .where(eq(integrationConnections.id, conn.id));
  if (status === "REAUTH_REQUIRED" && conn.status !== "REAUTH_REQUIRED") await flagReauth(conn, s.reason ?? "Connection expired");
  return 1;
}

async function flagReauth(conn: typeof integrationConnections.$inferSelect, reason: string) {
  await db
    .update(integrationConnections)
    .set({ status: "REAUTH_REQUIRED", lastError: reason })
    .where(eq(integrationConnections.id, conn.id));
  await notifyRoles(db, conn.workspaceId, ["OWNER", "ADMIN"], {
    kind: "connection.reauth",
    title: conn.provider === "META_ADS" ? "Meta Ads needs reconnecting" : "Google Ads needs reconnecting",
    body: reason.slice(0, 200),
    href: "/integrations",
    dedupeKey: `reauth:${conn.id}:${isoDate(new Date())}`,
  });
}

async function runStructure(conn: typeof integrationConnections.$inferSelect, account: typeof adAccounts.$inferSelect) {
  const a = await adapter();
  const r = ref(conn);
  let rows = 0;
  const camps = await a.listCampaigns(r, account.externalId);
  for (const c of camps) {
    await db
      .insert(campaigns)
      .values({
        workspaceId: account.workspaceId,
        adAccountId: account.id,
        provider: account.provider,
        externalId: c.externalId,
        name: c.name,
        status: c.status ?? null,
        objective: c.objective ?? null,
        dailyBudget: c.dailyBudget != null ? String(c.dailyBudget) : null,
        startDate: c.startDate ?? null,
      })
      .onConflictDoUpdate({
        target: [campaigns.adAccountId, campaigns.externalId],
        set: {
          name: c.name,
          status: c.status ?? null,
          objective: c.objective ?? null,
          dailyBudget: c.dailyBudget != null ? String(c.dailyBudget) : null,
        },
      });
    rows++;
  }
  const campMap = await campaignMap(account.id);
  for (const g of await a.listAdGroups(r, account.externalId)) {
    const campaignId = campMap.get(g.campaignExternalId);
    if (!campaignId) continue;
    await db
      .insert(adGroups)
      .values({ workspaceId: account.workspaceId, campaignId, externalId: g.externalId, name: g.name, status: g.status ?? null })
      .onConflictDoUpdate({ target: [adGroups.campaignId, adGroups.externalId], set: { name: g.name, status: g.status ?? null } });
    rows++;
  }
  const groupMap = await adGroupMap(account.id);
  for (const ad of await a.listAds(r, account.externalId)) {
    const adGroupId = groupMap.get(ad.adGroupExternalId);
    if (!adGroupId) continue;
    await db
      .insert(ads)
      .values({ workspaceId: account.workspaceId, adGroupId, externalId: ad.externalId, name: ad.name, status: ad.status ?? null })
      .onConflictDoUpdate({ target: [ads.adGroupId, ads.externalId], set: { name: ad.name, status: ad.status ?? null } });
    rows++;
  }
  for (const f of await a.listLeadForms(r, account.externalId)) {
    await db
      .insert(leadForms)
      .values({ workspaceId: account.workspaceId, adAccountId: account.id, externalId: f.externalId, name: f.name, pageId: f.pageId ?? null })
      .onConflictDoUpdate({ target: [leadForms.adAccountId, leadForms.externalId], set: { name: f.name } });
    rows++;
  }
  await setCursor(account.workspaceId, account.id, "structure", new Date().toISOString());
  return rows;
}

async function campaignMap(adAccountId: string) {
  const rows = await db.select({ id: campaigns.id, ext: campaigns.externalId }).from(campaigns).where(eq(campaigns.adAccountId, adAccountId));
  return new Map(rows.map((r) => [r.ext, r.id]));
}
async function adGroupMap(adAccountId: string) {
  const rows = await db
    .select({ id: adGroups.id, ext: adGroups.externalId })
    .from(adGroups)
    .innerJoin(campaigns, eq(campaigns.id, adGroups.campaignId))
    .where(eq(campaigns.adAccountId, adAccountId));
  return new Map(rows.map((r) => [r.ext, r.id]));
}
async function adMap(adAccountId: string) {
  const rows = await db
    .select({ id: ads.id, ext: ads.externalId })
    .from(ads)
    .innerJoin(adGroups, eq(adGroups.id, ads.adGroupId))
    .innerJoin(campaigns, eq(campaigns.id, adGroups.campaignId))
    .where(eq(campaigns.adAccountId, adAccountId));
  return new Map(rows.map((r) => [r.ext, r.id]));
}

async function ensureStructure(conn: typeof integrationConnections.$inferSelect, account: typeof adAccounts.$inferSelect) {
  const m = await campaignMap(account.id);
  if (m.size === 0) await runStructure(conn, account);
}

async function runMetrics(
  conn: typeof integrationConnections.$inferSelect,
  account: typeof adAccounts.$inferSelect,
  rangeStart: string,
  rangeEnd: string,
) {
  const a = await adapter();
  await ensureStructure(conn, account);
  let campMap = await campaignMap(account.id);
  let refreshedStructure = false;
  let rows = 0;
  // 30-day windows with a checkpoint after each, so a restart resumes instead of starting over.
  for (let start = new Date(rangeStart + "T00:00:00Z"); isoDate(start) <= rangeEnd; ) {
    const endD = new Date(Math.min(start.getTime() + 29 * 86400_000, new Date(rangeEnd + "T00:00:00Z").getTime()));
    const metrics = await a.getDailyMetrics(ref(conn), account.externalId, isoDate(start), isoDate(endD));
    if (!refreshedStructure && metrics.some((m) => !campMap.has(m.campaignExternalId))) {
      await runStructure(conn, account);
      campMap = await campaignMap(account.id);
      refreshedStructure = true;
    }
    for (const m of metrics) {
      const campaignId = campMap.get(m.campaignExternalId);
      if (!campaignId) continue;
      await db
        .insert(campaignMetricDaily)
        .values({
          workspaceId: account.workspaceId,
          campaignId,
          date: m.date,
          impressions: m.impressions,
          reach: m.reach,
          clicks: m.clicks,
          spend: m.spend.toFixed(2),
          platformLeads: m.leads,
          currency: account.currency,
          source: a.mode === "live" ? "composio" : "sandbox",
        })
        // Upsert by (campaign, date): provider revisions update the row, history is never duplicated.
        .onConflictDoUpdate({
          target: [campaignMetricDaily.campaignId, campaignMetricDaily.date],
          set: {
            impressions: m.impressions,
            reach: m.reach,
            clicks: m.clicks,
            spend: m.spend.toFixed(2),
            platformLeads: m.leads,
            fetchedAt: new Date(),
          },
        });
      rows++;
    }
    await setCursor(account.workspaceId, account.id, "metrics", isoDate(endD));
    start = new Date(endD.getTime() + 86400_000);
  }
  return rows;
}

async function runLeads(
  conn: typeof integrationConnections.$inferSelect,
  account: typeof adAccounts.$inferSelect,
  ws: typeof workspaces.$inferSelect,
) {
  const a = await adapter();
  await ensureStructure(conn, account);
  const cursor = await getCursor(account.id, "leads");
  // Google keeps lead-form data for 60 days.
  const maxBack = account.provider === "GOOGLE_ADS" ? Math.min(ws.settings.backfillDays, 59) : ws.settings.backfillDays;
  // One-hour overlap: dedupe makes re-reads free and protects against provider clock skew.
  const since = cursor ? new Date(new Date(cursor).getTime() - 3600_000) : daysAgo(maxBack);
  const forms = await db.select().from(leadForms).where(eq(leadForms.adAccountId, account.id));
  const list = await a.listLeads(ref(conn), account.externalId, {
    since,
    forms: forms.map((f) => ({ externalId: f.externalId, name: f.name, pageId: f.pageId })),
  });
  const [cMap, gMap, aMap] = await Promise.all([campaignMap(account.id), adGroupMap(account.id), adMap(account.id)]);
  const fMap = new Map(forms.map((f) => [f.externalId, f.id]));
  let created = 0;
  let maxSeen = cursor ? new Date(cursor) : since;
  list.sort((x, y) => x.createdAt.localeCompare(y.createdAt));
  for (const l of list) {
    const res = await ingestLead({
      workspaceId: account.workspaceId,
      source: account.provider,
      externalLeadId: l.externalId,
      submittedAt: new Date(l.createdAt),
      adAccountId: account.id,
      campaignId: l.campaignExternalId ? cMap.get(l.campaignExternalId) ?? null : null,
      adGroupId: l.adGroupExternalId ? gMap.get(l.adGroupExternalId) ?? null : null,
      adId: l.adExternalId ? aMap.get(l.adExternalId) ?? null : null,
      formId: l.formExternalId ? fMap.get(l.formExternalId) ?? null : null,
      fields: l.fields,
      raw: l.raw,
    });
    if (res.created) created++;
    const at = new Date(l.createdAt);
    if (at > maxSeen) maxSeen = at;
  }
  await setCursor(account.workspaceId, account.id, "leads", maxSeen.toISOString());
  return created;
}

/* ----------------------------------------------------------------- runner */

export type RunResult = { status: "SUCCESS" | "FAILED" | "SKIPPED"; retry: boolean; rows: number; error?: string };

export async function runSyncJob(jobId: string): Promise<RunResult> {
  const { job, conn, account, ws } = await loadContext(jobId);
  if (job.status === "SUCCESS") return { status: "SKIPPED", retry: false, rows: job.rowsUpserted };
  const fail = async (errorClass: (typeof syncJobs.$inferSelect)["errorClass"], message: string, retry: boolean) => {
    await db
      .update(syncJobs)
      .set({ status: retry ? "QUEUED" : "FAILED", errorClass, errorMessage: message.slice(0, 1000), finishedAt: retry ? null : new Date() })
      .where(eq(syncJobs.id, job.id));
    return { status: "FAILED" as const, retry, rows: 0, error: message };
  };
  if (!conn || !conn.composioConnectedAccountId) return fail("VALIDATION", "Connection no longer exists", false);
  if (conn.status === "REVOKED") return fail("EXPIRED_CONNECTION", "Connection was disconnected", false);
  if (conn.status === "PAUSED" && job.kind !== "HEALTH") return fail("VALIDATION", "Connection is paused", false);
  if (conn.status === "REAUTH_REQUIRED" && job.kind !== "HEALTH") return fail("EXPIRED_CONNECTION", "Reconnect required", false);
  if (job.kind !== "DISCOVER" && job.kind !== "HEALTH" && !account) return fail("VALIDATION", "Ad account not found", false);

  // Claimed in one statement, so a job picked up twice (a click and the scheduler) runs once.
  const [claimed] = await db
    .update(syncJobs)
    .set({ status: "RUNNING", startedAt: new Date(), attempts: sql`${syncJobs.attempts} + 1`, errorClass: null, errorMessage: null })
    .where(and(eq(syncJobs.id, job.id), inArray(syncJobs.status, ["QUEUED", "FAILED"])))
    .returning({ id: syncJobs.id });
  if (!claimed) return { status: "SKIPPED", retry: false, rows: 0 };

  try {
    let rows = 0;
    switch (job.kind) {
      case "DISCOVER":
        rows = await runDiscover(conn);
        break;
      case "HEALTH":
        rows = await runHealth(conn);
        break;
      case "STRUCTURE":
        rows = await runStructure(conn, account!);
        break;
      case "METRICS":
        rows = await runMetrics(
          conn,
          account!,
          job.rangeStart ?? isoDate(daysAgo(3)),
          job.rangeEnd ?? isoDate(new Date()),
        );
        break;
      case "LEADS":
        rows = await runLeads(conn, account!, ws);
        break;
    }
    const now = new Date();
    await db
      .update(syncJobs)
      .set({ status: "SUCCESS", rowsUpserted: rows, finishedAt: now })
      .where(eq(syncJobs.id, job.id));
    if (account && job.kind !== "HEALTH") await db.update(adAccounts).set({ lastSyncAt: now }).where(eq(adAccounts.id, account.id));
    if (job.kind !== "HEALTH")
      await db
        .update(integrationConnections)
        .set({ lastSyncAt: now, ...(conn.status === "ERROR" ? { status: "ACTIVE", lastError: null } : {}) })
        .where(eq(integrationConnections.id, conn.id));
    return { status: "SUCCESS", retry: false, rows };
  } catch (e) {
    const pe = e instanceof ProviderError ? e : new ProviderError("UNKNOWN", e instanceof Error ? e.message : String(e), true);
    if (pe.errorClass === "EXPIRED_CONNECTION") await flagReauth(conn, pe.message);
    const retry = pe.retryable && job.attempts + 1 < 5;
    if (!retry && pe.errorClass === "PERMISSION") {
      await db.update(integrationConnections).set({ lastError: pe.message.slice(0, 500) }).where(eq(integrationConnections.id, conn.id));
    }
    return fail(pe.errorClass, pe.message, retry);
  }
}

/** Longer than any job may take: past this, the process running it was stopped. */
const STUCK_MS = 20 * 60_000;

/**
 * Runs waiting jobs one by one until `deadline`, for hosts without a worker (see /api/cron/tick).
 * A job that fails with a temporary error stays QUEUED, so the next tick retries it.
 */
export async function runQueuedJobs(deadline: number) {
  const stuck = and(eq(syncJobs.status, "RUNNING"), lt(syncJobs.startedAt, new Date(Date.now() - STUCK_MS)));
  await db.update(syncJobs).set({ status: "FAILED", errorClass: "UNKNOWN", errorMessage: "Stopped before it finished", finishedAt: new Date() }).where(and(stuck, gte(syncJobs.attempts, 5)));
  await db.update(syncJobs).set({ status: "QUEUED" }).where(stuck);

  const seen: string[] = [];
  while (Date.now() < deadline) {
    const [next] = await db
      .select({ id: syncJobs.id })
      .from(syncJobs)
      .where(
        and(
          eq(syncJobs.status, "QUEUED"),
          seen.length ? notInArray(syncJobs.id, seen) : undefined,
          // One job at a time per ad account: structure, then metrics, then leads.
          or(isNull(syncJobs.adAccountId), sql`not exists (select 1 from sync_jobs r where r.ad_account_id = ${syncJobs.adAccountId} and r.status = 'RUNNING')`),
        ),
      )
      .orderBy(asc(syncJobs.createdAt))
      .limit(1);
    if (!next) break;
    seen.push(next.id);
    await runSyncJob(next.id).catch((e) => console.error("sync job failed", next.id, e));
  }
  return seen.length;
}

/** Initial import after an admin selects accounts: hierarchy → metrics backfill → leads. */
export async function planInitialImport(workspaceId: string, adAccountId: string) {
  const [acc] = await db.select().from(adAccounts).where(eq(adAccounts.id, adAccountId));
  const [ws] = await db.select().from(workspaces).where(eq(workspaces.id, workspaceId));
  if (!acc?.connectionId || !ws) return [];
  const base = { workspaceId, connectionId: acc.connectionId, adAccountId, trigger: "initial" };
  const jobs = [
    await createSyncJob({ ...base, kind: "STRUCTURE" }),
    await createSyncJob({
      ...base,
      kind: "METRICS",
      rangeStart: isoDate(daysAgo(ws.settings.backfillDays)),
      rangeEnd: isoDate(new Date()),
    }),
    await createSyncJob({ ...base, kind: "LEADS" }),
  ];
  return jobs.filter(Boolean).map((j) => j!.id);
}

/* -------------------------------------------------------------- scheduler */

/**
 * Runs every minute (worker) or via /api/cron/tick. Plans due jobs with time-bucketed idempotency
 * keys so two schedulers never create the same job twice, and runs SLA / overdue / retention checks.
 */
export async function schedulerTick(now = new Date()) {
  const planned: string[] = [];
  const allWs = await db.select().from(workspaces);
  for (const ws of allWs) {
    const accs = await db
      .select({ acc: adAccounts, conn: integrationConnections })
      .from(adAccounts)
      .innerJoin(integrationConnections, eq(integrationConnections.id, adAccounts.connectionId))
      .where(
        and(
          eq(adAccounts.workspaceId, ws.id),
          eq(adAccounts.selected, true),
          eq(adAccounts.paused, false),
          eq(integrationConnections.status, "ACTIVE"),
        ),
      );
    const bucket = (minutes: number) => Math.floor(now.getTime() / (minutes * 60_000));
    for (const { acc, conn } of accs) {
      const running = await db
        .select({ id: syncJobs.id })
        .from(syncJobs)
        .where(and(eq(syncJobs.adAccountId, acc.id), eq(syncJobs.status, "RUNNING"), gte(syncJobs.startedAt, new Date(now.getTime() - 30 * 60_000))))
        .limit(1);
      if (running.length) continue;
      const base = { workspaceId: ws.id, connectionId: conn.id, adAccountId: acc.id, trigger: "schedule" };
      const leadsEvery = Math.max(2, ws.settings.syncLeadsEveryMinutes);
      const metricsEvery = Math.max(30, ws.settings.syncMetricsEveryMinutes);
      const j1 = await createSyncJob({ ...base, kind: "LEADS", idempotencyKey: `LEADS:${acc.id}:${leadsEvery}:${bucket(leadsEvery)}` });
      const j2 = await createSyncJob({
        ...base,
        kind: "METRICS",
        rangeStart: isoDate(daysAgo(3)),
        rangeEnd: isoDate(now),
        idempotencyKey: `METRICS:${acc.id}:${metricsEvery}:${bucket(metricsEvery)}`,
      });
      const j3 = await createSyncJob({ ...base, kind: "STRUCTURE", idempotencyKey: `STRUCTURE:${acc.id}:${bucket(240)}` });
      // Daily reconciliation of the last 7 days (providers revise recent metrics).
      const j4 = await createSyncJob({
        ...base,
        kind: "METRICS",
        rangeStart: isoDate(daysAgo(7)),
        rangeEnd: isoDate(now),
        idempotencyKey: `RECONCILE:${acc.id}:${isoDate(now)}`,
      });
      for (const j of [j1, j2, j3, j4]) if (j) planned.push(j.id);
    }
    const conns = await db
      .select()
      .from(integrationConnections)
      .where(and(eq(integrationConnections.workspaceId, ws.id), inArray(integrationConnections.status, ["ACTIVE", "REAUTH_REQUIRED", "ERROR"])));
    for (const c of conns) {
      const j = await createSyncJob({
        workspaceId: ws.id,
        connectionId: c.id,
        kind: "HEALTH",
        trigger: "schedule",
        idempotencyKey: `HEALTH:${c.id}:${isoDate(now)}`,
      });
      if (j) planned.push(j.id);
    }
    await slaChecks(ws, now);
  }
  return planned;
}

async function slaChecks(ws: typeof workspaces.$inferSelect, now: Date) {
  const slaCutoff = new Date(now.getTime() - ws.settings.slaMinutes * 60_000);
  // Only recent leads: historical backfill shouldn't flood people with alerts.
  const breached = await db
    .select({ id: leads.id, name: leads.fullName, ownerId: leads.ownerId })
    .from(leads)
    .where(
      and(
        eq(leads.workspaceId, ws.id),
        eq(leads.status, "NEW"),
        isNull(leads.mergedIntoId),
        lt(leads.submittedAt, slaCutoff),
        gte(leads.submittedAt, new Date(now.getTime() - 2 * 86400_000)),
      ),
    )
    .limit(200);
  for (const l of breached) {
    const input = {
      kind: "lead.sla",
      title: `${l.name || "Lead"} not contacted within ${ws.settings.slaMinutes} min`,
      href: `/leads/${l.id}`,
      dedupeKey: `sla:${l.id}`,
    };
    if (l.ownerId) await notify(db, { workspaceId: ws.id, userId: l.ownerId, ...input });
    await notifyRoles(db, ws.id, ["MANAGER"], input);
  }
  const overdue = await db
    .select({ id: tasks.id, title: tasks.title, assigneeId: tasks.assigneeId, leadId: tasks.leadId })
    .from(tasks)
    .where(and(eq(tasks.workspaceId, ws.id), eq(tasks.done, false), lt(tasks.dueAt, now), gte(tasks.dueAt, new Date(now.getTime() - 3 * 86400_000))))
    .limit(200);
  for (const t of overdue) {
    if (!t.assigneeId) continue;
    await notify(db, {
      workspaceId: ws.id,
      userId: t.assigneeId,
      kind: "task.overdue",
      title: `Overdue: ${t.title}`,
      href: t.leadId ? `/leads/${t.leadId}` : "/activities",
      dedupeKey: `overdue:${t.id}`,
    });
  }
}

/**
 * Nightly cleanup: erases the personal data of stale, non-won leads past the retention window,
 * then drops expired logins and old technical logs.
 */
export async function retentionSweep(now = new Date()) {
  let erased = 0;
  for (const ws of await db.select().from(workspaces)) {
    const cutoff = new Date(now.getTime() - ws.settings.retentionDays * 86400_000);
    // One transaction: a lead tagged "erased" is skipped next time, so it must be erased completely.
    erased += await db.transaction(async (tx) => {
      const res = await tx
        .update(leads)
        .set({
          fullName: "Erased",
          email: null,
          phone: null,
          emailNormalized: null,
          phoneNormalized: null,
          rawPayload: null,
          customFields: {},
          lostReason: null,
          tags: sql`array_append(array_remove(${leads.tags}, 'erased'), 'erased')`,
        })
        .where(and(eq(leads.workspaceId, ws.id), lt(leads.submittedAt, cutoff), sql`${leads.status} <> 'WON'`, sql`not ('erased' = any(${leads.tags}))`))
        .returning({ id: leads.id });
      // Chunked: Postgres allows 65,535 parameters per query.
      for (let i = 0; i < res.length; i += 5000) {
        const ids = res.slice(i, i + 5000).map((r) => r.id);
        await tx.delete(leadAnswers).where(inArray(leadAnswers.leadId, ids));
        await tx.delete(notes).where(inArray(notes.leadId, ids));
        await tx.update(calls).set({ notes: null }).where(inArray(calls.leadId, ids));
        await tx.update(tasks).set({ title: "Erased" }).where(inArray(tasks.leadId, ids));
        // Free text inside the timeline; event types, statuses and dates stay for reporting.
        await tx
          .update(activities)
          .set({ data: sql`${activities.data} - array['notes', 'title', 'reason', 'fromName']` })
          .where(inArray(activities.leadId, ids));
        await tx.delete(notifications).where(inArray(notifications.href, ids.map((id) => `/leads/${id}`)));
      }
      return res.length;
    });
  }
  const monthAgo = new Date(now.getTime() - 30 * 86400_000);
  await db.delete(sessions).where(lt(sessions.expiresAt, now));
  await db.delete(rateLimits).where(lt(rateLimits.resetAt, now));
  await db.delete(syncJobs).where(lt(syncJobs.createdAt, monthAgo));
  await db.delete(webhookEvents).where(lt(webhookEvents.receivedAt, monthAgo));
  return erased;
}
