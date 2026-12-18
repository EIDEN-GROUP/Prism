import { and, asc, eq, getTableColumns, gte, inArray, isNull, lt, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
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
import { adapter, canReadLeads, ProviderError, type ConnRef, type MetricDTO } from "@/lib/composio";
import { translate, type DictKey } from "@/lib/i18n/dict";
import { ingestLead, notify, notifyRoles } from "@/lib/leads/core";

const isoDate = (d: Date) => d.toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86400_000);

/** Campaign numbers are imported this far back. Meta keeps 37 months; days without ads cost nothing. */
const HISTORY_DAYS = 1095;
const CHUNK = 1000;

const chunks = <T,>(rows: T[], n = CHUNK) => Array.from({ length: Math.ceil(rows.length / n) }, (_, i) => rows.slice(i * n, (i + 1) * n));
/** Last one wins. One INSERT may not touch the same row twice, and provider pages can overlap. */
const uniqueBy = <T,>(rows: T[], key: (r: T) => string) => [...new Map(rows.map((r) => [key(r), r])).values()];
/** For upserts: "take the new value" for these columns. */
function incoming<T extends PgTable>(table: T, ...keys: (keyof T["_"]["columns"] & string)[]) {
  const cols = getTableColumns(table);
  return Object.fromEntries(keys.map((k) => [k, sql`excluded.${sql.identifier(cols[k]!.name)}`])) as Record<string, SQL>;
}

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
export async function getCursor(adAccountId: string, objectType: string) {
  const [c] = await db
    .select()
    .from(syncCursors)
    .where(and(eq(syncCursors.adAccountId, adAccountId), eq(syncCursors.objectType, objectType)));
  return c?.cursor ?? null;
}

/**
 * Saves how far a long job got. If its process is stopped, the next run continues from there, and a
 * job that keeps moving is neither taken for a stuck one nor given up on.
 */
async function checkpoint(jobId: string, progressed: boolean, patch: { rangeEnd?: string } = {}) {
  await db.update(syncJobs).set({ ...patch, startedAt: new Date(), ...(progressed ? { attempts: 1 } : {}) }).where(eq(syncJobs.id, jobId));
}

/* ------------------------------------------------------------- job kinds */

type Conn = typeof integrationConnections.$inferSelect;
type Account = typeof adAccounts.$inferSelect;

async function runDiscover(conn: Conn) {
  const a = await adapter();
  const [accounts, granted] = await Promise.all([a.listAdAccounts(ref(conn)), a.grantedPermissions(ref(conn))]);
  await db
    .update(integrationConnections)
    .set({ grantedScopesSummary: granted ? granted.join(",") : null })
    .where(eq(integrationConnections.id, conn.id));
  // Reconnecting makes a new connection, so a new attempt that still lacks access alerts again.
  if (!canReadLeads({ provider: conn.provider, grantedScopesSummary: granted ? granted.join(",") : null })) await alertAdmins(conn.workspaceId, "leadsBlocked", `leads-blocked:${conn.id}`);
  const rows = uniqueBy(accounts, (x) => x.externalId).map((acc) => ({
    workspaceId: conn.workspaceId,
    connectionId: conn.id,
    provider: conn.provider,
    externalId: acc.externalId,
    name: acc.name,
    currency: acc.currency ?? null,
    timezone: acc.timezone ?? null,
    amountSpent: acc.spent != null ? acc.spent.toFixed(2) : null,
  }));
  for (const part of chunks(rows))
    await db
      .insert(adAccounts)
      .values(part)
      .onConflictDoUpdate({
        target: [adAccounts.workspaceId, adAccounts.provider, adAccounts.externalId],
        // Reconnecting re-attaches existing accounts instead of duplicating them.
        set: incoming(adAccounts, "connectionId", "name", "currency", "timezone", "amountSpent"),
      });
  return rows.length;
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
  // New ad accounts and changed permissions show up without reconnecting.
  return status === "ACTIVE" ? runDiscover(conn) : 1;
}

/** Tells owners and admins, in their language, about something they can fix. Once per `dedupeKey`. */
const alertAdmins = (workspaceId: string, key: "syncFailed" | "emptyAccount" | "leadsBlocked", dedupeKey: string, vars: (tr: (k: DictKey) => string) => Record<string, string> = () => ({})) =>
  notifyRoles(db, workspaceId, ["OWNER", "ADMIN"], {
    kind: `sync.${key}`,
    href: "/integrations",
    dedupeKey,
    text: (locale) => {
      const v = vars((k) => translate(locale, k));
      return { title: translate(locale, `alert.${key}.title`, v), body: translate(locale, `alert.${key}.body`, v) };
    },
  });

/** A sync that gave up, at most once a day per account and kind of data. */
const alertFailed = (job: typeof syncJobs.$inferSelect, name: string | undefined, reason: string) =>
  alertAdmins(job.workspaceId, "syncFailed", `sync-failed:${job.adAccountId ?? job.connectionId}:${job.kind}:${isoDate(new Date())}`, (tr) => ({
    what: tr(`integrations.kind.${job.kind}`),
    name: name ? ` (${name})` : "",
    reason: reason.slice(0, 160),
  }));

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

async function runStructure(conn: Conn, account: Account) {
  const a = await adapter();
  const r = ref(conn);
  const { workspaceId } = account;

  const camps = uniqueBy(await a.listCampaigns(r, account.externalId), (c) => c.externalId);
  for (const part of chunks(camps))
    await db
      .insert(campaigns)
      .values(
        part.map((c) => ({
          workspaceId,
          adAccountId: account.id,
          provider: account.provider,
          externalId: c.externalId,
          name: c.name,
          status: c.status ?? null,
          objective: c.objective ?? null,
          dailyBudget: c.dailyBudget != null ? String(c.dailyBudget) : null,
          startDate: c.startDate ?? null,
        })),
      )
      .onConflictDoUpdate({ target: [campaigns.adAccountId, campaigns.externalId], set: incoming(campaigns, "name", "status", "objective", "dailyBudget") });

  const campMap = await campaignMap(account.id);
  // The platform no longer lists these, so they were deleted there. Their history stays.
  const listed = new Set(camps.map((c) => c.externalId));
  const gone = [...campMap].filter(([ext]) => !listed.has(ext)).map(([, id]) => id);
  for (const part of chunks(gone)) await db.update(campaigns).set({ status: "DELETED" }).where(inArray(campaigns.id, part));

  const groups = uniqueBy(await a.listAdGroups(r, account.externalId), (g) => g.externalId).flatMap((g) => {
    const campaignId = campMap.get(g.campaignExternalId);
    return campaignId ? [{ workspaceId, campaignId, externalId: g.externalId, name: g.name, status: g.status ?? null }] : [];
  });
  for (const part of chunks(groups))
    await db.insert(adGroups).values(part).onConflictDoUpdate({ target: [adGroups.campaignId, adGroups.externalId], set: incoming(adGroups, "name", "status") });

  const groupMap = await adGroupMap(account.id);
  const adRows = uniqueBy(await a.listAds(r, account.externalId), (x) => x.externalId).flatMap((x) => {
    const adGroupId = groupMap.get(x.adGroupExternalId);
    return adGroupId ? [{ workspaceId, adGroupId, externalId: x.externalId, name: x.name, status: x.status ?? null }] : [];
  });
  for (const part of chunks(adRows)) await db.insert(ads).values(part).onConflictDoUpdate({ target: [ads.adGroupId, ads.externalId], set: incoming(ads, "name", "status") });

  const forms = uniqueBy(await a.listLeadForms(r, account.externalId), (f) => f.externalId).map((f) => ({
    workspaceId,
    adAccountId: account.id,
    externalId: f.externalId,
    name: f.name,
    pageId: f.pageId ?? null,
  }));
  for (const part of chunks(forms)) await db.insert(leadForms).values(part).onConflictDoUpdate({ target: [leadForms.adAccountId, leadForms.externalId], set: incoming(leadForms, "name", "pageId") });

  await setCursor(workspaceId, account.id, "structure", new Date().toISOString());
  return camps.length + groups.length + adRows.length + forms.length;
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

async function ensureStructure(conn: Conn, account: Account) {
  const m = await campaignMap(account.id);
  if (m.size === 0) await runStructure(conn, account);
}

const DAY = 86400_000;
const day = (d: string) => Date.parse(d + "T00:00:00Z");

/** Meta refuses a period with too much data in it, so ask for halves until it fits. */
async function metricsFor(conn: Conn, account: Account, since: string, until: string): Promise<MetricDTO[]> {
  try {
    return await (await adapter()).getDailyMetrics(ref(conn), account.externalId, since, until);
  } catch (e) {
    if (since === until || !(e instanceof Error) || !/reduce the amount of data/i.test(e.message)) throw e;
    const mid = isoDate(new Date(day(since) + Math.floor((day(until) - day(since)) / DAY / 2) * DAY));
    return [...(await metricsFor(conn, account, since, mid)), ...(await metricsFor(conn, account, isoDate(new Date(day(mid) + DAY)), until))];
  }
}

async function runMetrics(conn: Conn, account: Account, jobId: string, rangeStart: string, rangeEnd: string) {
  const source = (await adapter()).mode === "live" ? "composio" : "sandbox";
  await ensureStructure(conn, account);
  let campMap = await campaignMap(account.id);
  let refreshedStructure = false;
  let rows = 0;
  // 90-day windows, newest first: recent numbers show up right away, and a stopped job resumes.
  for (let end = rangeEnd; end >= rangeStart; ) {
    const start = isoDate(new Date(Math.max(day(end) - 89 * DAY, day(rangeStart))));
    const metrics = uniqueBy(await metricsFor(conn, account, start, end), (m) => `${m.campaignExternalId}:${m.date}`);
    const unknown = () => metrics.filter((m) => !campMap.has(m.campaignExternalId));
    if (!refreshedStructure && unknown().length) {
      await runStructure(conn, account);
      campMap = await campaignMap(account.id);
      refreshedStructure = true;
    }
    // Deleted campaigns are no longer listed, but their spend counts, so keep them too.
    const deleted = uniqueBy(unknown(), (m) => m.campaignExternalId);
    if (deleted.length) {
      for (const part of chunks(deleted))
        await db
          .insert(campaigns)
          .values(part.map((m) => ({ workspaceId: account.workspaceId, adAccountId: account.id, provider: account.provider, externalId: m.campaignExternalId, name: m.campaignName || m.campaignExternalId, status: "DELETED" })))
          .onConflictDoNothing();
      campMap = await campaignMap(account.id);
    }
    // Upsert by (campaign, date): provider revisions update the row, history is never duplicated.
    for (const part of chunks(metrics))
      await db
        .insert(campaignMetricDaily)
        .values(
          part.map((m) => ({
            workspaceId: account.workspaceId,
            campaignId: campMap.get(m.campaignExternalId)!,
            date: m.date,
            impressions: m.impressions,
            reach: m.reach,
            clicks: m.clicks,
            spend: m.spend.toFixed(2),
            platformLeads: m.leads,
            currency: account.currency,
            source,
            fetchedAt: new Date(),
          })),
        )
        .onConflictDoUpdate({
          target: [campaignMetricDaily.campaignId, campaignMetricDaily.date],
          set: incoming(campaignMetricDaily, "impressions", "reach", "clicks", "spend", "platformLeads", "fetchedAt"),
        });
    rows += metrics.length;
    end = isoDate(new Date(day(start) - DAY));
    if (end >= rangeStart) await checkpoint(jobId, true, { rangeEnd: end });
  }
  await setCursor(account.workspaceId, account.id, "metrics", rangeEnd);
  return rows;
}

async function runLeads(conn: Conn, account: Account, ws: typeof workspaces.$inferSelect, jobId: string): Promise<{ rows: number; warning?: string }> {
  if (!canReadLeads(conn)) throw new ProviderError("PERMISSION", "Meta hasn't given Prism permission to read leads (leads_retrieval).");
  const a = await adapter();
  await ensureStructure(conn, account);
  // Google keeps lead-form data for 60 days.
  const maxBack = account.provider === "GOOGLE_ADS" ? Math.min(ws.settings.backfillDays, 59) : ws.settings.backfillDays;
  const forms = await db.select().from(leadForms).where(eq(leadForms.adAccountId, account.id));
  const [cMap, gMap, aMap] = await Promise.all([campaignMap(account.id), adGroupMap(account.id), adMap(account.id)]);
  const fMap = new Map(forms.map((f) => [f.externalId, f.id]));
  const asDto = (f: (typeof forms)[number]) => ({ externalId: f.externalId, name: f.name, pageId: f.pageId });
  // Meta is read form by form, each with its own cursor, so a form found later still gets its older leads.
  const sources = account.provider === "META_ADS" ? forms.map((f) => ({ key: `leads:${f.externalId}`, name: f.name, forms: [asDto(f)] })) : [{ key: "leads", name: "", forms: forms.map(asDto) }];

  let rows = 0;
  const failed: { name: string; error: unknown }[] = [];
  for (const src of sources) {
    const cursor = await getCursor(account.id, src.key);
    // One-hour overlap: dedupe makes re-reads free and protects against provider clock skew.
    const since = cursor ? new Date(new Date(cursor).getTime() - 3600_000) : daysAgo(maxBack);
    let list;
    try {
      list = await a.listLeads(ref(conn), account.externalId, { since, forms: src.forms });
    } catch (e) {
      // One unreadable form must not hold back the others; a temporary problem is worth a retry.
      if (sources.length === 1 || !(e instanceof ProviderError) || e.retryable || e.errorClass === "EXPIRED_CONNECTION") throw e;
      failed.push({ name: src.name, error: e });
      continue;
    }
    list.sort((x, y) => x.createdAt.localeCompare(y.createdAt));
    let maxSeen = cursor ? new Date(cursor) : since;
    for (const part of chunks(list, 200)) {
      const before = rows;
      const known = new Set(
        (
          await db
            .select({ ext: leads.externalLeadId })
            .from(leads)
            .where(and(eq(leads.workspaceId, account.workspaceId), eq(leads.source, account.provider), inArray(leads.externalLeadId, part.map((l) => l.externalId))))
        ).map((x) => x.ext),
      );
      for (const l of part) {
        if (known.has(l.externalId)) continue;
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
        if (res.created) rows++;
      }
      const last = new Date(part.at(-1)!.createdAt);
      if (last > maxSeen) maxSeen = last;
      // Oldest first, so everything up to here is in: a stopped job continues from this lead.
      await setCursor(account.workspaceId, account.id, src.key, maxSeen.toISOString());
      await checkpoint(jobId, rows > before);
    }
    if (!list.length) await setCursor(account.workspaceId, account.id, src.key, maxSeen.toISOString());
  }
  if (failed.length && failed.length === sources.length) throw failed[0]!.error;
  return { rows, warning: failed.length ? `Couldn't read ${failed.length} of ${sources.length} forms: ${failed.map((f) => f.name).join(", ")}` : undefined };
}

/* ----------------------------------------------------------------- runner */

export type RunResult = { status: "SUCCESS" | "PARTIAL" | "FAILED" | "SKIPPED"; retry: boolean; rows: number; error?: string };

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
    let warning: string | undefined;
    switch (job.kind) {
      case "DISCOVER":
        rows = await runDiscover(conn);
        break;
      case "HEALTH":
        rows = await runHealth(conn);
        break;
      case "STRUCTURE":
        rows = await runStructure(conn, account!);
        if (!rows) await alertAdmins(account!.workspaceId, "emptyAccount", `empty:${account!.id}`, () => ({ name: account!.name }));
        break;
      case "METRICS":
        rows = await runMetrics(
          conn,
          account!,
          job.id,
          job.rangeStart ?? isoDate(daysAgo(3)),
          job.rangeEnd ?? isoDate(new Date()),
        );
        break;
      case "LEADS":
        ({ rows, warning } = await runLeads(conn, account!, ws, job.id));
        break;
    }
    const now = new Date();
    const status = warning ? "PARTIAL" : "SUCCESS";
    await db
      .update(syncJobs)
      .set({ status, rowsUpserted: rows, errorMessage: warning?.slice(0, 1000) ?? null, finishedAt: now })
      .where(eq(syncJobs.id, job.id));
    if (account && job.kind !== "HEALTH") await db.update(adAccounts).set({ lastSyncAt: now }).where(eq(adAccounts.id, account.id));
    if (job.kind !== "HEALTH")
      await db
        .update(integrationConnections)
        .set({ lastSyncAt: now, ...(conn.status === "ERROR" ? { status: "ACTIVE", lastError: null } : {}) })
        .where(eq(integrationConnections.id, conn.id));
    return { status, retry: false, rows };
  } catch (e) {
    const pe = e instanceof ProviderError ? e : new ProviderError("UNKNOWN", e instanceof Error ? e.message : String(e), true);
    if (pe.errorClass === "EXPIRED_CONNECTION") await flagReauth(conn, pe.message);
    // Rate limits pass by themselves but can take an hour; the scheduler tries every two minutes.
    const [now] = await db.select({ attempts: syncJobs.attempts }).from(syncJobs).where(eq(syncJobs.id, job.id));
    const retry = pe.retryable && (now?.attempts ?? 5) < (pe.errorClass === "RATE_LIMIT" ? 40 : 5);
    if (!retry && pe.errorClass === "PERMISSION") {
      await db.update(integrationConnections).set({ lastError: pe.message.slice(0, 500) }).where(eq(integrationConnections.id, conn.id));
    }
    const result = await fail(pe.errorClass, pe.message, retry);
    // An expired connection and missing lead access have alerts of their own.
    if (!retry && pe.errorClass !== "EXPIRED_CONNECTION" && !(job.kind === "LEADS" && !canReadLeads(conn))) await alertFailed(job, account?.name, pe.message);
    return result;
  }
}

/** Vercel stops a process after 5 minutes, and long jobs report progress: past this, it was stopped. */
const STUCK_MS = 10 * 60_000;

/**
 * Runs waiting jobs one by one until `deadline`, for hosts without a worker (see /api/cron/tick).
 * A job that fails with a temporary error stays QUEUED, so the next tick retries it.
 */
export async function runQueuedJobs(deadline: number) {
  const stuck = and(eq(syncJobs.status, "RUNNING"), lt(syncJobs.startedAt, new Date(Date.now() - STUCK_MS)));
  const lost = await db
    .update(syncJobs)
    .set({ status: "FAILED", errorClass: "UNKNOWN", errorMessage: "Stopped before it finished", finishedAt: new Date() })
    .where(and(stuck, gte(syncJobs.attempts, 5)))
    .returning();
  for (const job of lost) await alertFailed(job, undefined, "Stopped before it finished");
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
  const [conn] = await db.select().from(integrationConnections).where(eq(integrationConnections.id, acc.connectionId));
  if (!conn) return [];
  const base = { workspaceId, connectionId: acc.connectionId, adAccountId, trigger: "initial" };
  const jobs = [
    await createSyncJob({ ...base, kind: "STRUCTURE" }),
    await createSyncJob({
      ...base,
      kind: "METRICS",
      rangeStart: isoDate(daysAgo(HISTORY_DAYS)),
      rangeEnd: isoDate(new Date()),
    }),
    canReadLeads(conn) ? await createSyncJob({ ...base, kind: "LEADS" }) : null,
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
      const j1 = canReadLeads(conn) ? await createSyncJob({ ...base, kind: "LEADS", idempotencyKey: `LEADS:${acc.id}:${leadsEvery}:${bucket(leadsEvery)}` }) : null;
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
        idempotencyKey: `HEALTH:${c.id}:${Math.floor(now.getTime() / (360 * 60_000))}`,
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
