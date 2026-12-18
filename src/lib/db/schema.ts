import { sql } from "drizzle-orm";
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/* ------------------------------------------------------------------ enums */

export const roleEnum = pgEnum("role", ["OWNER", "ADMIN", "MANAGER", "AGENT", "ANALYST", "VIEWER"]);
export const providerEnum = pgEnum("provider", ["META_ADS", "GOOGLE_ADS"]);
export const leadSourceEnum = pgEnum("lead_source", ["META_ADS", "GOOGLE_ADS", "MANUAL", "IMPORT"]);
export const connectionStatusEnum = pgEnum("connection_status", [
  "PENDING",
  "ACTIVE",
  "PAUSED",
  "REAUTH_REQUIRED",
  "ERROR",
  "REVOKED",
]);
export const leadStatusEnum = pgEnum("lead_status", [
  "NEW",
  "CONTACTING",
  "QUALIFIED",
  "APPOINTMENT",
  "WON",
  "DISQUALIFIED",
  "LOST",
]);
export const priorityEnum = pgEnum("priority", ["LOW", "NORMAL", "HIGH", "URGENT"]);
export const callOutcomeEnum = pgEnum("call_outcome", [
  "ANSWERED",
  "NO_ANSWER",
  "BUSY",
  "INVALID_NUMBER",
  "VOICEMAIL",
  "CALLBACK_REQUESTED",
]);
export const taskKindEnum = pgEnum("task_kind", ["CALLBACK", "FOLLOW_UP", "TODO"]);
export const syncKindEnum = pgEnum("sync_kind", ["DISCOVER", "STRUCTURE", "METRICS", "LEADS", "HEALTH"]);
export const syncStatusEnum = pgEnum("sync_status", ["QUEUED", "RUNNING", "SUCCESS", "PARTIAL", "FAILED"]);
export const syncErrorEnum = pgEnum("sync_error", [
  "PERMISSION",
  "EXPIRED_CONNECTION",
  "RATE_LIMIT",
  "VALIDATION",
  "PROVIDER_OUTAGE",
  "UNSUPPORTED_FIELD",
  "UNKNOWN",
]);

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const createdAt = () => ts("created_at").notNull().defaultNow();
const updatedAt = () =>
  ts("updated_at")
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

/* ------------------------------------------------------- workspace & access */

export type WorkspaceSettings = {
  slaMinutes: number;
  autoAssign: "OFF" | "ROUND_ROBIN";
  backfillDays: number;
  syncLeadsEveryMinutes: number;
  syncMetricsEveryMinutes: number;
  retentionDays: number;
  /** SHA-256 of the key a connected Google Sheet sends leads with. */
  inboxHash?: string | null;
  inboxAt?: string | null;
};

export const workspaces = pgTable("workspaces", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  timezone: text("timezone").notNull().default("Africa/Casablanca"),
  currency: text("currency").notNull().default("MAD"),
  settings: jsonb("settings")
    .$type<WorkspaceSettings>()
    .notNull()
    .default({
      slaMinutes: 15,
      autoAssign: "ROUND_ROBIN",
      backfillDays: 90,
      syncLeadsEveryMinutes: 10,
      syncMetricsEveryMinutes: 120,
      retentionDays: 730,
    }),
  rrCursor: integer("rr_cursor").notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  locale: text("locale").notNull().default("en"),
  disabled: boolean("disabled").notNull().default(false),
  lastLoginAt: ts("last_login_at"),
  createdAt: createdAt(),
});

export const teams = pgTable(
  "teams",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("teams_ws_name").on(t.workspaceId, t.name)],
);

export const memberships = pgTable(
  "memberships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: roleEnum("role").notNull().default("AGENT"),
    teamId: uuid("team_id").references(() => teams.id, { onDelete: "set null" }),
    /** Included in round-robin assignment. */
    available: boolean("available").notNull().default(true),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("memberships_ws_user").on(t.workspaceId, t.userId)],
);

export const sessions = pgTable(
  "sessions",
  {
    /** SHA-256 of the opaque cookie token. The raw token never touches the DB. */
    id: text("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    expiresAt: ts("expires_at").notNull(),
    ip: text("ip"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
  },
  (t) => [index("sessions_user").on(t.userId)],
);

export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  count: integer("count").notNull().default(0),
  resetAt: ts("reset_at").notNull(),
});

/* ------------------------------------------------------------ integrations */

export const integrationConnections = pgTable(
  "integration_connections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    provider: providerEnum("provider").notNull(),
    composioUserId: text("composio_user_id").notNull(),
    composioConnectedAccountId: text("composio_connected_account_id"),
    composioAuthConfigId: text("composio_auth_config_id"),
    /** Random nonce bound to the connect flow; verified on callback. */
    stateNonce: text("state_nonce"),
    label: text("label"),
    status: connectionStatusEnum("status").notNull().default("PENDING"),
    grantedScopesSummary: text("granted_scopes_summary"),
    lastError: text("last_error"),
    lastVerifiedAt: ts("last_verified_at"),
    lastSyncAt: ts("last_sync_at"),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("conn_ws").on(t.workspaceId),
    uniqueIndex("conn_composio_account").on(t.composioConnectedAccountId),
  ],
);

export const adAccounts = pgTable(
  "ad_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    connectionId: uuid("connection_id").references(() => integrationConnections.id, { onDelete: "set null" }),
    provider: providerEnum("provider").notNull(),
    externalId: text("external_id").notNull(),
    name: text("name").notNull(),
    currency: text("currency"),
    timezone: text("timezone"),
    /** All-time spend reported by the platform; null when unknown. */
    amountSpent: numeric("amount_spent", { precision: 16, scale: 2 }),
    /** Admin chose to sync this account. */
    selected: boolean("selected").notNull().default(false),
    /** Admin paused syncing without disconnecting. */
    paused: boolean("paused").notNull().default(false),
    lastSyncAt: ts("last_sync_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("ad_accounts_ext").on(t.workspaceId, t.provider, t.externalId)],
);

export const campaigns = pgTable(
  "campaigns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    adAccountId: uuid("ad_account_id")
      .notNull()
      .references(() => adAccounts.id, { onDelete: "cascade" }),
    provider: providerEnum("provider").notNull(),
    externalId: text("external_id").notNull(),
    name: text("name").notNull(),
    status: text("status"),
    objective: text("objective"),
    dailyBudget: numeric("daily_budget", { precision: 14, scale: 2 }),
    startDate: date("start_date"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("campaigns_ext").on(t.adAccountId, t.externalId), index("campaigns_ws").on(t.workspaceId)],
);

export const adGroups = pgTable(
  "ad_groups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    externalId: text("external_id").notNull(),
    name: text("name").notNull(),
    status: text("status"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("ad_groups_ext").on(t.campaignId, t.externalId)],
);

export const ads = pgTable(
  "ads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    adGroupId: uuid("ad_group_id")
      .notNull()
      .references(() => adGroups.id, { onDelete: "cascade" }),
    externalId: text("external_id").notNull(),
    name: text("name").notNull(),
    status: text("status"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("ads_ext").on(t.adGroupId, t.externalId)],
);

export const leadForms = pgTable(
  "lead_forms",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    adAccountId: uuid("ad_account_id")
      .notNull()
      .references(() => adAccounts.id, { onDelete: "cascade" }),
    externalId: text("external_id").notNull(),
    name: text("name").notNull(),
    pageId: text("page_id"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("lead_forms_ext").on(t.adAccountId, t.externalId)],
);

export const campaignMetricDaily = pgTable(
  "campaign_metric_daily",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    impressions: integer("impressions").notNull().default(0),
    reach: integer("reach").notNull().default(0),
    clicks: integer("clicks").notNull().default(0),
    spend: numeric("spend", { precision: 14, scale: 2 }).notNull().default("0"),
    platformLeads: integer("platform_leads").notNull().default(0),
    currency: text("currency"),
    source: text("source").notNull().default("composio"),
    fetchedAt: ts("fetched_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("cmd_campaign_date").on(t.campaignId, t.date),
    index("cmd_ws_date").on(t.workspaceId, t.date),
  ],
);

export const syncJobs = pgTable(
  "sync_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    connectionId: uuid("connection_id").references(() => integrationConnections.id, { onDelete: "cascade" }),
    adAccountId: uuid("ad_account_id").references(() => adAccounts.id, { onDelete: "cascade" }),
    kind: syncKindEnum("kind").notNull(),
    status: syncStatusEnum("status").notNull().default("QUEUED"),
    rangeStart: date("range_start"),
    rangeEnd: date("range_end"),
    attempts: integer("attempts").notNull().default(0),
    rowsUpserted: integer("rows_upserted").notNull().default(0),
    errorClass: syncErrorEnum("error_class"),
    errorMessage: text("error_message"),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    trigger: text("trigger").notNull().default("schedule"),
    startedAt: ts("started_at"),
    finishedAt: ts("finished_at"),
    createdAt: createdAt(),
  },
  (t) => [index("sync_jobs_ws_created").on(t.workspaceId, t.createdAt), index("sync_jobs_account_status").on(t.adAccountId, t.status)],
);

export const syncCursors = pgTable(
  "sync_cursors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    adAccountId: uuid("ad_account_id")
      .notNull()
      .references(() => adAccounts.id, { onDelete: "cascade" }),
    objectType: text("object_type").notNull(),
    cursor: text("cursor").notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("sync_cursors_unique").on(t.adAccountId, t.objectType)],
);

export const webhookEvents = pgTable("webhook_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  externalId: text("external_id").notNull().unique(),
  workspaceId: uuid("workspace_id").references(() => workspaces.id, { onDelete: "cascade" }),
  triggerSlug: text("trigger_slug"),
  connectedAccountId: text("connected_account_id"),
  payload: jsonb("payload").notNull(),
  status: text("status").notNull().default("RECEIVED"),
  error: text("error"),
  receivedAt: createdAt(),
  processedAt: ts("processed_at"),
});

/* ------------------------------------------------------------------- leads */

export const leads = pgTable(
  "leads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    source: leadSourceEnum("source").notNull(),
    externalLeadId: text("external_lead_id"),
    adAccountId: uuid("ad_account_id").references(() => adAccounts.id, { onDelete: "set null" }),
    campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
    adGroupId: uuid("ad_group_id").references(() => adGroups.id, { onDelete: "set null" }),
    adId: uuid("ad_id").references(() => ads.id, { onDelete: "set null" }),
    formId: uuid("form_id").references(() => leadForms.id, { onDelete: "set null" }),
    fullName: text("full_name").notNull().default(""),
    email: text("email"),
    phone: text("phone"),
    emailNormalized: text("email_normalized"),
    phoneNormalized: text("phone_normalized"),
    city: text("city"),
    productInterest: text("product_interest"),
    status: leadStatusEnum("status").notNull().default("NEW"),
    outcome: text("outcome"),
    priority: priorityEnum("priority").notNull().default("NORMAL"),
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
    teamId: uuid("team_id").references(() => teams.id, { onDelete: "set null" }),
    tags: text("tags")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    submittedAt: ts("submitted_at").notNull().defaultNow(),
    firstContactedAt: ts("first_contacted_at"),
    qualifiedAt: ts("qualified_at"),
    appointmentAt: ts("appointment_at"),
    lastActivityAt: ts("last_activity_at"),
    nextFollowUpAt: ts("next_follow_up_at"),
    convertedAt: ts("converted_at"),
    dealValue: numeric("deal_value", { precision: 14, scale: 2 }),
    lostReason: text("lost_reason"),
    consent: jsonb("consent").$type<Record<string, unknown>>(),
    /** Restricted raw provider payload, kept for debugging/remapping. */
    rawPayload: jsonb("raw_payload"),
    customFields: jsonb("custom_fields").$type<Record<string, string>>().notNull().default({}),
    mergedIntoId: uuid("merged_into_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("leads_external").on(t.workspaceId, t.source, t.externalLeadId),
    index("leads_ws_status").on(t.workspaceId, t.status),
    index("leads_ws_owner").on(t.workspaceId, t.ownerId),
    index("leads_ws_submitted").on(t.workspaceId, t.submittedAt),
    index("leads_ws_updated").on(t.workspaceId, t.updatedAt),
    index("leads_ws_phone").on(t.workspaceId, t.phoneNormalized),
    index("leads_ws_email").on(t.workspaceId, t.emailNormalized),
    index("leads_campaign").on(t.campaignId, t.submittedAt),
  ],
);

export const leadAnswers = pgTable(
  "lead_answers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    questionKey: text("question_key").notNull(),
    label: text("label").notNull(),
    value: text("value").notNull(),
    /** Which source submission this answer came from (kept after merges). */
    sourceLeadExternalId: text("source_lead_external_id"),
  },
  (t) => [index("lead_answers_lead").on(t.leadId)],
);

export const calls = pgTable(
  "calls",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    startedAt: ts("started_at").notNull().defaultNow(),
    durationSec: integer("duration_sec"),
    outcome: callOutcomeEnum("outcome").notNull(),
    notes: text("notes"),
    createdAt: createdAt(),
  },
  (t) => [index("calls_ws_started").on(t.workspaceId, t.startedAt), index("calls_lead").on(t.leadId)],
);

export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "cascade" }),
    assigneeId: uuid("assignee_id").references(() => users.id, { onDelete: "set null" }),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    kind: taskKindEnum("kind").notNull().default("FOLLOW_UP"),
    title: text("title").notNull(),
    dueAt: ts("due_at").notNull(),
    done: boolean("done").notNull().default(false),
    doneAt: ts("done_at"),
    createdAt: createdAt(),
  },
  (t) => [index("tasks_ws_due").on(t.workspaceId, t.done, t.dueAt), index("tasks_lead").on(t.leadId)],
);

export const notes = pgTable(
  "notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("notes_lead").on(t.leadId)],
);

export const activities = pgTable(
  "activities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    type: text("type").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index("activities_lead").on(t.leadId, t.createdAt)],
);

/* -------------------------------------------------------------- governance */

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    entityType: text("entity_type"),
    entityId: text("entity_id"),
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
    ip: text("ip"),
    createdAt: createdAt(),
  },
  (t) => [index("audit_ws_created").on(t.workspaceId, t.createdAt)],
);

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    body: text("body"),
    href: text("href"),
    /** Dedupe key so repeated SLA checks don't spam. */
    dedupeKey: text("dedupe_key"),
    readAt: ts("read_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("notifications_user").on(t.userId, t.readAt),
    uniqueIndex("notifications_dedupe").on(t.userId, t.dedupeKey),
  ],
);

export const savedViews = pgTable("saved_views", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  query: text("query").notNull(),
  createdAt: createdAt(),
});

export const customFields = pgTable(
  "custom_fields",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    label: text("label").notNull(),
    type: text("type").notNull().default("text"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("custom_fields_key").on(t.workspaceId, t.key)],
);

export type Role = (typeof roleEnum.enumValues)[number];
export type LeadStatus = (typeof leadStatusEnum.enumValues)[number];
export type CallOutcome = (typeof callOutcomeEnum.enumValues)[number];
export type Provider = (typeof providerEnum.enumValues)[number];
export type Priority = (typeof priorityEnum.enumValues)[number];
