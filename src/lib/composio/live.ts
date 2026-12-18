
import { Composio } from "@composio/core";
import { env } from "@/lib/env";
import { GAQL, GOOGLE, META, TOOLKIT } from "./actions";
import {
  classifyError,
  ProviderError,
  type AdAccountDTO,
  type AdDTO,
  type AdGroupDTO,
  type AdsAdapter,
  type CampaignDTO,
  type ConnRef,
  type ConnectionStatus,
  type LeadDTO,
  type LeadFormDTO,
  type MetricDTO,
} from "./types";

type Json = Record<string, unknown>;

/* --------------------------------------------------------------- helpers */

const camel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

/** Reads a dotted path tolerating snake_case/camelCase differences between toolkit versions. */
function get(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const part of path.split(".")) {
    if (cur == null || typeof cur !== "object") return undefined;
    const o = cur as Json;
    cur = part in o ? o[part] : o[camel(part)];
  }
  return cur;
}
const str = (v: unknown) => (v == null ? null : String(v));
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Composio wraps provider payloads differently per action; find the record array. */
function records(data: unknown, depth = 0): Json[] {
  if (Array.isArray(data)) {
    if (data.length && data.every((x) => x && typeof x === "object" && "results" in (x as Json))) {
      return data.flatMap((b) => records((b as Json).results, depth + 1));
    }
    return data as Json[];
  }
  if (!data || typeof data !== "object" || depth > 4) return [];
  const o = data as Json;
  for (const k of ["data", "results", "response_data", "responseData", "items", "accounts", "resourceNames", "resource_names"]) {
    if (k in o) {
      const r = records(o[k], depth + 1);
      if (r.length || Array.isArray(o[k])) return r;
    }
  }
  for (const v of Object.values(o)) {
    if (Array.isArray(v) && v.length && typeof v[0] === "object") return v as Json[];
  }
  return [];
}
function nextCursor(data: unknown): string | null {
  const after = get(data, "paging.cursors.after") ?? get(data, "data.paging.cursors.after");
  const next = get(data, "paging.next") ?? get(data, "data.paging.next");
  return next && after ? String(after) : null;
}
const actId = (id: string) => (id.startsWith("act_") ? id : `act_${id}`);
/** Meta gives account spend in cents, except for currencies that have none (yen, won…). */
const fromMinor = (v: unknown, currency: string | null) => {
  const digits = currency ? new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits : 2;
  return num(v) / (digits === 0 ? 1 : 100);
};
const customerId = (id: string) => id.replace(/\D/g, "");
const gaqlTime = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ");

/* --------------------------------------------------------------- adapter */

export class LiveComposioAdapter implements AdsAdapter {
  readonly mode = "live" as const;
  private client: Composio;

  constructor() {
    const key = env().COMPOSIO_API_KEY;
    if (!key) throw new Error("COMPOSIO_API_KEY is required in live mode");
    this.client = new Composio({ apiKey: key });
  }

  private async exec(slug: string, conn: ConnRef, args: Json): Promise<unknown> {
    let res;
    try {
      res = await this.client.tools.execute(slug, {
        userId: conn.composioUserId,
        connectedAccountId: conn.connectedAccountId,
        arguments: args,
        dangerouslySkipVersionCheck: true,
      });
    } catch (e) {
      throw classifyError(e instanceof Error ? e.message : String(e));
    }
    if (!res.successful) throw classifyError(res.error ?? `${slug} failed`);
    return res.data;
  }

  /** `endpoint` is relative to the toolkit's base URL, so Composio picks the Graph API version. */
  private async proxy(conn: ConnRef, endpoint: string, params: Record<string, string | number> = {}) {
    try {
      const res = await this.client.tools.proxyExecute({
        endpoint,
        method: "GET",
        connectedAccountId: conn.connectedAccountId,
        userId: conn.composioUserId,
        parameters: Object.entries(params).map(([name, value]) => ({ in: "query" as const, name, value })),
      });
      const status = (res as { status?: number }).status ?? 200;
      // No ids in the message: classifyError() would read digits such as 429 as a status code.
      if (status >= 400) throw new Error(`proxy ${endpoint.split("/").pop()} returned ${status}: ${JSON.stringify(res.data).slice(0, 300)}`);
      return res.data;
    } catch (e) {
      if (e instanceof ProviderError) throw e;
      throw classifyError(e instanceof Error ? e.message : String(e));
    }
  }

  /** Follows Graph `after` cursors to the end. Throws rather than return a silently cut list. */
  private async metaPages(fetchPage: (after: { after?: string }) => Promise<unknown>): Promise<Json[]> {
    const out: Json[] = [];
    let after: string | null = null;
    for (let i = 0; i < 200; i++) {
      const data = await fetchPage(after ? { after } : {});
      out.push(...records(data));
      after = nextCursor(data);
      if (!after) return out;
    }
    throw new ProviderError("UNKNOWN", "Meta list did not end after 200 pages");
  }
  private metaAll(slug: string, conn: ConnRef, args: Json) {
    return this.metaPages((after) => this.exec(slug, conn, { ...args, ...after }));
  }
  private proxyAll(conn: ConnRef, endpoint: string, params: Record<string, string | number>) {
    return this.metaPages((after) => this.proxy(conn, endpoint, { ...params, ...after }));
  }

  private async gaql(conn: ConnRef, accountId: string, query: string): Promise<Json[]> {
    const data = await this.exec(GOOGLE.searchStream, conn, { customer_id: customerId(accountId), query });
    return records(data);
  }

  private async authConfigFor(provider: ConnRef["provider"]) {
    const e = env();
    const pinned = provider === "META_ADS" ? e.COMPOSIO_META_AUTH_CONFIG_ID : e.COMPOSIO_GOOGLE_AUTH_CONFIG_ID;
    if (pinned) return pinned;
    const toolkit = TOOLKIT[provider];
    const list = await this.client.authConfigs.list({ toolkit });
    const items = ((list as { items?: { id: string; status?: string; isComposioManaged?: boolean }[] }).items ?? []).filter((c) => c.status !== "DISABLED");
    // Your own app can be given more permissions (such as reading leads) than Composio's shared one.
    let id = (items.find((c) => c.isComposioManaged === false) ?? items[0])?.id;
    if (!id) {
      const created = await this.client.authConfigs.create(toolkit, { type: "use_composio_managed_auth" });
      id = (created as { id: string }).id;
    }
    return id;
  }

  async startConnection(input: { provider: ConnRef["provider"]; composioUserId: string; callbackUrl: string }) {
    const authConfigId = await this.authConfigFor(input.provider);
    const req = await this.client.connectedAccounts.link(input.composioUserId, authConfigId, {
      callbackUrl: input.callbackUrl,
      // Reconnecting makes the new connection while the old one still works; the callback then removes the old one.
      allowMultiple: true,
    });
    if (!req.redirectUrl) throw new ProviderError("VALIDATION", "Composio did not return a connect link");
    return { redirectUrl: req.redirectUrl, connectedAccountId: req.id, authConfigId };
  }

  async getConnectionStatus(id: string): Promise<{ status: ConnectionStatus; reason?: string | null }> {
    const acc = await this.client.connectedAccounts.get(id);
    const s = String(acc.status).toUpperCase();
    const map: Record<string, ConnectionStatus> = {
      ACTIVE: "ACTIVE",
      INITIATED: "PENDING",
      INITIALIZING: "PENDING",
      EXPIRED: "EXPIRED",
      FAILED: "FAILED",
      INACTIVE: "REVOKED",
    };
    return { status: map[s] ?? "FAILED", reason: acc.statusReason };
  }

  async disconnect(id: string) {
    try {
      await this.client.connectedAccounts.delete(id);
    } catch (e) {
      // Already removed on Composio's side is fine; anything else is surfaced.
      if (!/not.?found|404/i.test(String(e))) throw e;
    }
  }

  async grantedPermissions(conn: ConnRef) {
    if (conn.provider !== "META_ADS") return null;
    const rows = await this.proxyAll(conn, "/me/permissions", { limit: 200 });
    return rows.filter((r) => r.status === "granted").map((r) => String(r.permission));
  }

  async listAdAccounts(conn: ConnRef): Promise<AdAccountDTO[]> {
    if (conn.provider === "META_ADS") {
      const rows = await this.proxyAll(conn, "/me/adaccounts", { fields: "id,name,currency,timezone_name,amount_spent", limit: 200 });
      return rows
        .map((r) => ({
          externalId: actId(String(r.id ?? r.account_id ?? "")),
          name: String(r.name ?? r.id),
          currency: str(r.currency),
          timezone: str(r.timezone_name),
          spent: r.amount_spent == null ? null : fromMinor(r.amount_spent, str(r.currency)),
        }))
        .filter((a) => a.externalId !== "act_");
    }
    const data = await this.exec(GOOGLE.listCustomers, conn, {});
    const names = records(data).length
      ? records(data).map((r) => String(r.resourceName ?? r.resource_name ?? r.id ?? r))
      : ((get(data, "resourceNames") ?? get(data, "resource_names") ?? []) as string[]);
    const out: AdAccountDTO[] = [];
    for (const rn of names) {
      const id = customerId(String(rn));
      if (!id) continue;
      try {
        const [c] = await this.gaql(conn, id, GAQL.customer);
        out.push({
          externalId: id,
          name: String(get(c, "customer.descriptive_name") ?? id),
          currency: str(get(c, "customer.currency_code")),
          timezone: str(get(c, "customer.time_zone")),
        });
      } catch {
        // Manager accounts can't be queried for metrics directly; still list them.
        out.push({ externalId: id, name: id });
      }
    }
    return out;
  }

  async listCampaigns(conn: ConnRef, account: string): Promise<CampaignDTO[]> {
    if (conn.provider === "META_ADS") {
      const rows = await this.proxyAll(conn, `/${actId(account)}/campaigns`, {
        fields: "id,name,status,effective_status,objective,daily_budget,start_time",
        // Archived campaigns are left out unless asked for, yet their spend counts. Meta refuses DELETED here.
        effective_status: JSON.stringify(["ACTIVE", "PAUSED", "ARCHIVED", "IN_PROCESS", "WITH_ISSUES"]),
        limit: 200,
      });
      return rows.map((r) => ({
        externalId: String(r.id),
        name: String(r.name ?? r.id),
        status: str(r.effective_status ?? r.status),
        objective: str(r.objective),
        dailyBudget: r.daily_budget != null ? num(r.daily_budget) / 100 : null,
        startDate: r.start_time ? String(r.start_time).slice(0, 10) : null,
      }));
    }
    const rows = await this.gaql(conn, account, GAQL.campaigns);
    return rows.map((r) => ({
      externalId: String(get(r, "campaign.id")),
      name: String(get(r, "campaign.name")),
      status: str(get(r, "campaign.status")),
      objective: str(get(r, "campaign.advertising_channel_type")),
      dailyBudget: get(r, "campaign_budget.amount_micros") != null ? num(get(r, "campaign_budget.amount_micros")) / 1e6 : null,
      startDate: str(get(r, "campaign.start_date")),
    }));
  }

  async listAdGroups(conn: ConnRef, account: string): Promise<AdGroupDTO[]> {
    if (conn.provider === "META_ADS") {
      const rows = await this.proxyAll(conn, `/${actId(account)}/adsets`, {
        fields: "id,name,status,effective_status,campaign_id",
        limit: 200,
      });
      return rows.map((r) => ({
        externalId: String(r.id),
        campaignExternalId: String(r.campaign_id ?? get(r, "campaign.id")),
        name: String(r.name ?? r.id),
        status: str(r.effective_status ?? r.status),
      }));
    }
    const rows = await this.gaql(conn, account, GAQL.adGroups);
    return rows.map((r) => ({
      externalId: String(get(r, "ad_group.id")),
      campaignExternalId: String(get(r, "campaign.id")),
      name: String(get(r, "ad_group.name")),
      status: str(get(r, "ad_group.status")),
    }));
  }

  async listAds(conn: ConnRef, account: string): Promise<AdDTO[]> {
    if (conn.provider === "META_ADS") {
      const rows = await this.proxyAll(conn, `/${actId(account)}/ads`, {
        fields: "id,name,status,effective_status,adset_id",
        limit: 200,
      });
      return rows.map((r) => ({
        externalId: String(r.id),
        adGroupExternalId: String(r.adset_id ?? get(r, "adset.id")),
        name: String(r.name ?? r.id),
        status: str(r.effective_status ?? r.status),
      }));
    }
    const rows = await this.gaql(conn, account, GAQL.ads);
    return rows.map((r) => ({
      externalId: String(get(r, "ad_group_ad.ad.id")),
      adGroupExternalId: String(get(r, "ad_group.id")),
      name: String(get(r, "ad_group_ad.ad.name") ?? get(r, "ad_group_ad.ad.id")),
      status: str(get(r, "ad_group_ad.status")),
    }));
  }

  /** Forms used by this account's ads, plus every form on the pages the user manages. */
  async listLeadForms(conn: ConnRef, account: string): Promise<LeadFormDTO[]> {
    if (conn.provider !== "META_ADS") return [];
    const forms = new Map<string, LeadFormDTO>();
    const ads = await this.proxyAll(conn, `/${actId(account)}/ads`, {
      fields: "creative{object_story_spec{link_data{call_to_action},video_data{call_to_action}},asset_feed_spec{call_to_actions}}",
      limit: 100,
    });
    for (const m of JSON.stringify(ads).matchAll(/"lead_gen_form_id":"?(\d+)/g)) forms.set(m[1]!, { externalId: m[1]!, name: `Form ${m[1]}` });
    const pages = await this.proxyAll(conn, "/me/accounts", { fields: "id,name", limit: 100 });
    for (const p of pages) {
      const pageId = String(p.id);
      let rows: Json[];
      try {
        rows = await this.proxyAll(conn, `/${pageId}/leadgen_forms`, { fields: "id,name,status", limit: 100 });
      } catch (e) {
        // A page this person can't manage must not stop the forms already found through the ads.
        if (e instanceof ProviderError && ["RATE_LIMIT", "PROVIDER_OUTAGE"].includes(e.errorClass)) throw e;
        console.warn("[meta] lead forms of one page couldn't be listed:", e instanceof Error ? e.message.slice(0, 200) : e);
        continue;
      }
      for (const f of rows) forms.set(String(f.id), { externalId: String(f.id), name: String(f.name ?? f.id), pageId });
    }
    return [...forms.values()];
  }

  async getDailyMetrics(conn: ConnRef, account: string, since: string, until: string): Promise<MetricDTO[]> {
    if (conn.provider === "META_ADS") {
      const rows = await this.metaAll(META.insights, conn, {
        object_id: actId(account),
        level: "campaign",
        time_increment: 1,
        time_range: { since, until },
        fields: "campaign_id,campaign_name,impressions,reach,clicks,spend,actions,date_start",
        limit: 500,
      });
      return rows.map((r) => {
        const actions = (r.actions as { action_type: string; value: string }[] | undefined) ?? [];
        const leads = actions
          .filter((a) => a.action_type === "lead" || a.action_type === "onsite_conversion.lead_grouped")
          .reduce((s, a) => Math.max(s, num(a.value)), 0);
        return {
          campaignExternalId: String(r.campaign_id),
          campaignName: str(r.campaign_name),
          date: String(r.date_start).slice(0, 10),
          impressions: num(r.impressions),
          reach: num(r.reach),
          clicks: num(r.clicks),
          spend: num(r.spend),
          leads,
        };
      });
    }
    const rows = await this.gaql(conn, account, GAQL.metrics(since, until));
    return rows.map((r) => ({
      campaignExternalId: String(get(r, "campaign.id")),
      campaignName: str(get(r, "campaign.name")),
      date: String(get(r, "segments.date")),
      impressions: num(get(r, "metrics.impressions")),
      reach: 0,
      clicks: num(get(r, "metrics.clicks")),
      spend: num(get(r, "metrics.cost_micros")) / 1e6,
      leads: Math.round(num(get(r, "metrics.conversions"))),
    }));
  }

  async listLeads(conn: ConnRef, account: string, opts: { since: Date; forms: LeadFormDTO[] }): Promise<LeadDTO[]> {
    if (conn.provider === "META_ADS") {
      const out: LeadDTO[] = [];
      const sinceSec = Math.floor(opts.since.getTime() / 1000);
      for (const form of opts.forms) {
        const rows = await this.proxyAll(conn, `/${form.externalId}/leads`, {
          fields: "id,created_time,field_data,ad_id,adset_id,campaign_id",
          filtering: JSON.stringify([{ field: "time_created", operator: "GREATER_THAN", value: sinceSec }]),
          limit: 200,
        });
        for (const r of rows) {
          const fd = (r.field_data as { name: string; values: string[] }[] | undefined) ?? [];
          out.push({
            externalId: String(r.id),
            createdAt: new Date(String(r.created_time)).toISOString(),
            formExternalId: form.externalId,
            campaignExternalId: str(r.campaign_id),
            adGroupExternalId: str(r.adset_id),
            adExternalId: str(r.ad_id),
            fields: fd.map((f) => ({ key: f.name, label: f.name.replace(/_/g, " "), value: (f.values ?? []).join(", ") })),
            raw: r,
          });
        }
      }
      return out;
    }
    const rows = await this.gaql(conn, account, GAQL.leads(gaqlTime(opts.since)));
    return rows.map((r) => {
      const base = (get(r, "lead_form_submission_data.lead_form_submission_fields") as Json[] | undefined) ?? [];
      const custom = (get(r, "lead_form_submission_data.custom_lead_form_submission_fields") as Json[] | undefined) ?? [];
      const last = (v: unknown) => (v ? String(v).split("/").pop()?.split("~").pop() ?? null : null);
      return {
        externalId: String(get(r, "lead_form_submission_data.id")),
        createdAt: new Date(String(get(r, "lead_form_submission_data.submission_date_time")).replace(" ", "T")).toISOString(),
        formExternalId: last(get(r, "lead_form_submission_data.asset")),
        campaignExternalId: last(get(r, "lead_form_submission_data.campaign")),
        adGroupExternalId: last(get(r, "lead_form_submission_data.ad_group")),
        adExternalId: last(get(r, "lead_form_submission_data.ad_group_ad")),
        fields: [
          ...base.map((f) => ({
            key: String(get(f, "field_type")).toLowerCase(),
            label: String(get(f, "field_type")).toLowerCase().replace(/_/g, " "),
            value: String(get(f, "field_value") ?? ""),
          })),
          ...custom.map((f) => ({
            key: String(get(f, "question_text")),
            label: String(get(f, "question_text")),
            value: String(get(f, "field_value") ?? ""),
          })),
        ],
        raw: r,
      };
    });
  }

  /** Used by scripts/composio-inspect.ts to record the tested capability matrix. */
  async inspect(slugs: string[]) {
    const out: Record<string, unknown> = {};
    for (const slug of slugs) {
      try {
        const t = await this.client.tools.getRawComposioToolBySlug(slug);
        out[slug] = { ok: true, version: t.version, input: t.inputParameters };
      } catch (e) {
        out[slug] = { ok: false, error: String(e) };
      }
    }
    return out;
  }
}
