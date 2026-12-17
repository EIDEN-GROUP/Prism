import "server-only";
import { and, eq, gte, ilike, inArray, isNull, lt, lte, or, sql, type SQL } from "drizzle-orm";
import { leads } from "@/lib/db/schema";
import type { SessionContext } from "@/lib/auth/session";
import { leadScope } from "./queries";

export const VIEWS = ["all", "mine", "new", "notContacted", "noAnswer", "interested", "callbacks", "overdue", "converted", "lost"] as const;
export type View = (typeof VIEWS)[number];

export type LeadParams = {
  q?: string;
  view?: string;
  status?: string;
  owner?: string;
  source?: string;
  campaign?: string;
  priority?: string;
  from?: string;
  to?: string;
  sort?: string;
  page?: string;
};

const STATUSES = ["NEW", "CONTACTING", "QUALIFIED", "APPOINTMENT", "WON", "DISQUALIFIED", "LOST"] as const;
const SOURCES = ["META_ADS", "GOOGLE_ADS", "MANUAL", "IMPORT"] as const;
const PRIORITIES = ["LOW", "NORMAL", "HIGH", "URGENT"] as const;
const uuidRe = /^[0-9a-f-]{36}$/i;

export function buildLeadWhere(s: SessionContext, p: LeadParams): SQL {
  const conds: (SQL | undefined)[] = [leadScope(s)];
  const now = new Date();
  switch (p.view as View) {
    case "mine": conds.push(eq(leads.ownerId, s.user.id)); break;
    case "new": conds.push(eq(leads.status, "NEW")); break;
    case "notContacted": conds.push(isNull(leads.firstContactedAt), inArray(leads.status, ["NEW", "CONTACTING"])); break;
    case "noAnswer": conds.push(inArray(leads.outcome, ["NO_ANSWER", "BUSY"]), inArray(leads.status, ["NEW", "CONTACTING"])); break;
    case "interested": conds.push(eq(leads.outcome, "INTERESTED"), inArray(leads.status, ["CONTACTING", "QUALIFIED", "APPOINTMENT"])); break;
    case "callbacks":
      conds.push(
        or(
          eq(leads.outcome, "CALLBACK"),
          sql`exists (select 1 from tasks tk where tk.lead_id = "leads"."id" and tk.done = false and tk.kind = 'CALLBACK')`,
        ),
      );
      break;
    case "overdue": conds.push(lt(leads.nextFollowUpAt, now), inArray(leads.status, ["NEW", "CONTACTING", "QUALIFIED", "APPOINTMENT"])); break;
    case "converted": conds.push(eq(leads.status, "WON")); break;
    case "lost": conds.push(inArray(leads.status, ["LOST", "DISQUALIFIED"])); break;
  }
  if (p.status && (STATUSES as readonly string[]).includes(p.status)) conds.push(eq(leads.status, p.status as (typeof STATUSES)[number]));
  if (p.source && (SOURCES as readonly string[]).includes(p.source)) conds.push(eq(leads.source, p.source as (typeof SOURCES)[number]));
  if (p.priority && (PRIORITIES as readonly string[]).includes(p.priority)) conds.push(eq(leads.priority, p.priority as (typeof PRIORITIES)[number]));
  if (p.owner === "none") conds.push(isNull(leads.ownerId));
  else if (p.owner && uuidRe.test(p.owner)) conds.push(eq(leads.ownerId, p.owner));
  if (p.campaign && uuidRe.test(p.campaign)) conds.push(eq(leads.campaignId, p.campaign));
  if (p.from && /^\d{4}-\d{2}-\d{2}$/.test(p.from)) conds.push(gte(leads.submittedAt, new Date(p.from + "T00:00:00Z")));
  if (p.to && /^\d{4}-\d{2}-\d{2}$/.test(p.to)) conds.push(lte(leads.submittedAt, new Date(p.to + "T23:59:59Z")));
  const q = p.q?.trim().slice(0, 100);
  if (q) {
    const like = `%${q.replace(/[%_\\]/g, (m) => "\\" + m)}%`;
    const digits = q.replace(/\D/g, "");
    conds.push(
      or(
        ilike(leads.fullName, like),
        ilike(leads.email, like),
        ilike(leads.city, like),
        ilike(leads.productInterest, like),
        ilike(leads.externalLeadId, like),
        digits.length >= 4 ? ilike(leads.phoneNormalized, `%${digits.slice(-9)}%`) : undefined,
        sql`exists (select 1 from campaigns cs where cs.id = "leads"."campaign_id" and cs.name ilike ${like})`,
      ),
    );
  }
  return and(...conds)!;
}

export function leadOrder(sort?: string) {
  switch (sort) {
    case "oldest": return sql`${leads.submittedAt} asc`;
    case "followup": return sql`${leads.nextFollowUpAt} asc nulls last`;
    case "name": return sql`${leads.fullName} asc`;
    case "priority": return sql`case ${leads.priority} when 'URGENT' then 0 when 'HIGH' then 1 when 'NORMAL' then 2 else 3 end, ${leads.submittedAt} desc`;
    default: return sql`${leads.submittedAt} desc`;
  }
}
