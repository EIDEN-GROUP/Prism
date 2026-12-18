/**
 * Single place that maps our domain calls to Composio action slugs and argument shapes.
 * Verify against live schemas with `npm run composio:inspect` (writes docs/capability-matrix.json)
 * before every production release, as the blueprint requires.
 */
export const TOOLKIT = { META_ADS: "metaads", GOOGLE_ADS: "googleads" } as const;

/**
 * Ad accounts, campaigns, ad sets, ads, pages, forms and leads go through Composio's proxy instead: their
 * actions can't page past the first result set, skip archived campaigns, or can't filter leads by date.
 */
export const META = {
  insights: "METAADS_GET_INSIGHTS",
} as const;

export const GOOGLE = {
  listCustomers: "GOOGLEADS_LIST_ACCESSIBLE_CUSTOMERS",
  searchStream: "GOOGLEADS_SEARCH_STREAM_GAQL",
} as const;

export const ALL_ACTIONS = [...Object.values(META), ...Object.values(GOOGLE)];

export const GAQL = {
  customer: `SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.time_zone FROM customer LIMIT 1`,
  campaigns: `SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign.start_date, campaign_budget.amount_micros FROM campaign WHERE campaign.status != 'REMOVED'`,
  adGroups: `SELECT ad_group.id, ad_group.name, ad_group.status, campaign.id FROM ad_group WHERE ad_group.status != 'REMOVED'`,
  ads: `SELECT ad_group_ad.ad.id, ad_group_ad.ad.name, ad_group_ad.status, ad_group.id FROM ad_group_ad WHERE ad_group_ad.status != 'REMOVED'`,
  metrics: (since: string, until: string) =>
    `SELECT campaign.id, campaign.name, segments.date, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM campaign WHERE segments.date BETWEEN '${since}' AND '${until}'`,
  leads: (sinceIso: string) =>
    `SELECT lead_form_submission_data.id, lead_form_submission_data.submission_date_time, lead_form_submission_data.lead_form_submission_fields, lead_form_submission_data.custom_lead_form_submission_fields, lead_form_submission_data.campaign, lead_form_submission_data.ad_group, lead_form_submission_data.ad_group_ad, lead_form_submission_data.asset FROM lead_form_submission_data WHERE lead_form_submission_data.submission_date_time >= '${sinceIso}' ORDER BY lead_form_submission_data.submission_date_time`,
};
