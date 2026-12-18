import type { Provider } from "@/lib/db/schema";

export type ConnRef = {
  provider: Provider;
  composioUserId: string;
  connectedAccountId: string;
};

export type AdAccountDTO = {
  externalId: string;
  name: string;
  currency?: string | null;
  timezone?: string | null;
  /** All-time spend, so admins can tell the accounts they use from empty ones. Null when unknown. */
  spent?: number | null;
};
export type CampaignDTO = {
  externalId: string;
  name: string;
  status?: string | null;
  objective?: string | null;
  dailyBudget?: number | null;
  startDate?: string | null;
};
export type AdGroupDTO = { externalId: string; campaignExternalId: string; name: string; status?: string | null };
export type AdDTO = { externalId: string; adGroupExternalId: string; name: string; status?: string | null };
export type LeadFormDTO = { externalId: string; name: string; pageId?: string | null };
export type MetricDTO = {
  campaignExternalId: string;
  campaignName?: string | null;
  date: string; // YYYY-MM-DD
  impressions: number;
  reach: number;
  clicks: number;
  spend: number;
  leads: number;
};
export type LeadDTO = {
  externalId: string;
  createdAt: string; // ISO
  formExternalId?: string | null;
  campaignExternalId?: string | null;
  adGroupExternalId?: string | null;
  adExternalId?: string | null;
  fields: { key: string; label: string; value: string }[];
  raw: unknown;
};

export type ConnectionStatus = "ACTIVE" | "PENDING" | "EXPIRED" | "FAILED" | "REVOKED";

export interface AdsAdapter {
  readonly mode: "live" | "sandbox";
  startConnection(input: {
    provider: Provider;
    composioUserId: string;
    callbackUrl: string;
  }): Promise<{ redirectUrl: string; connectedAccountId: string; authConfigId?: string | null }>;
  getConnectionStatus(connectedAccountId: string): Promise<{ status: ConnectionStatus; reason?: string | null }>;
  disconnect(connectedAccountId: string): Promise<void>;
  /** What the user allowed on the consent screen, or null when the provider has no such list. */
  grantedPermissions(conn: ConnRef): Promise<string[] | null>;
  listAdAccounts(conn: ConnRef): Promise<AdAccountDTO[]>;
  listCampaigns(conn: ConnRef, accountExternalId: string): Promise<CampaignDTO[]>;
  listAdGroups(conn: ConnRef, accountExternalId: string): Promise<AdGroupDTO[]>;
  listAds(conn: ConnRef, accountExternalId: string): Promise<AdDTO[]>;
  listLeadForms(conn: ConnRef, accountExternalId: string): Promise<LeadFormDTO[]>;
  getDailyMetrics(conn: ConnRef, accountExternalId: string, since: string, until: string): Promise<MetricDTO[]>;
  listLeads(
    conn: ConnRef,
    accountExternalId: string,
    opts: { since: Date; forms: LeadFormDTO[] },
  ): Promise<LeadDTO[]>;
}

/** Without it Meta answers every lead request with an error, and hides the lead forms. */
export const LEADS_PERMISSION = "leads_retrieval";
export const canReadLeads = (c: { provider: Provider; grantedScopesSummary: string | null }) =>
  c.provider !== "META_ADS" || c.grantedScopesSummary == null || c.grantedScopesSummary.split(",").includes(LEADS_PERMISSION);

export type ProviderErrorClass =
  | "PERMISSION"
  | "EXPIRED_CONNECTION"
  | "RATE_LIMIT"
  | "VALIDATION"
  | "PROVIDER_OUTAGE"
  | "UNSUPPORTED_FIELD"
  | "UNKNOWN";

export class ProviderError extends Error {
  constructor(
    public readonly errorClass: ProviderErrorClass,
    message: string,
    public readonly retryable = false,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

/** Codes match as whole words only: provider messages are full of ids that contain 429, 500… */
export function classifyError(message: string): ProviderError {
  const m = message.toLowerCase();
  if (/expired|re-?auth|invalid_grant|token.*(revoked|invalid)|connection.*(inactive|not active)/.test(m))
    return new ProviderError("EXPIRED_CONNECTION", message);
  if (/\brate.?(limit|exceeded)|quota|too many|throttl|request limit|\b429\b|#17\b|#4\b|#32\b|#613\b/.test(m)) return new ProviderError("RATE_LIMIT", message, true);
  if (/permission|not authori[sz]ed|forbidden|\b403\b|#10\b|#200\b|\bscopes?\b/.test(m)) return new ProviderError("PERMISSION", message);
  if (/unsupported|unknown field|unrecognized field|cannot select/.test(m))
    return new ProviderError("UNSUPPORTED_FIELD", message);
  if (/invalid|validation|required|\b400\b/.test(m)) return new ProviderError("VALIDATION", message);
  if (/timeout|timed out|\b5\d\d\b|unavailable|econnreset|socket|fetch failed/.test(m))
    return new ProviderError("PROVIDER_OUTAGE", message, true);
  return new ProviderError("UNKNOWN", message, true);
}
