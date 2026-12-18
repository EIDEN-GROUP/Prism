import { sql } from "drizzle-orm";
import { leads } from "@/lib/db/schema";

/**
 * Whether a lead belongs to the connected ads: the platform delivered it, or it names a campaign or form Prism knows
 * from there. Leads added by hand, from other files, or with ids from an unknown account don't.
 */
export const verified = sql<boolean>`(${leads.source} in ('META_ADS', 'GOOGLE_ADS') and (${leads.rawPayload} is not null or ${leads.campaignId} is not null or ${leads.formId} is not null))`;
