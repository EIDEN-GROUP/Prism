import Papa from "papaparse";

export type ImportRow = {
  /** Meta's lead id, when the file has one: the same lead arriving later by sync is then recognised. */
  externalId: string | null;
  createdAt: string | null;
  campaignId: string | null;
  adGroupId: string | null;
  adId: string | null;
  formId: string | null;
  fields: { key: string; label: string; value: string }[];
};

/** Columns Meta adds around the answers. Names and states are already known, or not answers. */
const META_COLUMNS = new Set(["id", "lead_id", "created_time", "ad_id", "ad_name", "adset_id", "adset_name", "campaign_id", "campaign_name", "form_id", "form_name", "platform", "is_organic", "lead_status", "inbox_url"]);

/** Meta's downloads are often UTF-16, which browsers would read as gibberish. */
export function decodeFile(buf: ArrayBuffer) {
  const b = new Uint8Array(buf);
  const encoding = b[0] === 0xff && b[1] === 0xfe ? "utf-16le" : b[0] === 0xfe && b[1] === 0xff ? "utf-16be" : "utf-8";
  return new TextDecoder(encoding).decode(buf);
}

const keyOf = (header: string) => header.trim().toLowerCase().replace(/\s+/g, "_");
/** Meta writes ids as "l:123" or "ag:123" so that spreadsheets don't round them. */
const idOf = (v: string | undefined) => /^(?:[a-z]{1,3}:)?(\d{5,30})$/i.exec(v?.trim() ?? "")?.[1] ?? null;

function dateOf(v: string | undefined) {
  // Only dates that start with the year: 05/12/2026 is May in one country and December in another.
  if (!v || !/^\d{4}-\d{2}-\d{2}/.test(v.trim())) return null;
  const d = new Date(v.trim());
  return Number.isNaN(+d) ? null : d.toISOString();
}

export function parseLeads(text: string) {
  return rowsToLeads(Papa.parse<Record<string, string>>(text.replace(/^\uFEFF/, ""), { header: true, skipEmptyLines: "greedy" }).data);
}

/** Turns rows, keyed by column name, into leads. Rows without a phone number or an email are counted in `skipped`. */
export function rowsToLeads(data: Record<string, string>[]): { rows: ImportRow[]; skipped: number } {
  const rows: ImportRow[] = [];
  for (const raw of data) {
    const by = new Map(Object.entries(raw).map(([h, v]) => [keyOf(h), typeof v === "string" ? v : undefined]));
    const fields = Object.entries(raw)
      .filter(([h, v]) => h.trim() && typeof v === "string" && v.trim() && !META_COLUMNS.has(keyOf(h)))
      .map(([h, v]) => ({ key: keyOf(h).slice(0, 200), label: h.trim().replace(/_/g, " ").slice(0, 200), value: v.trim().replace(/^p:(?=[+\d])/, "").slice(0, 2000) }))
      .slice(0, 60);
    const reachable = fields.some((f) => (/e-?mail/.test(f.key) && f.value.includes("@")) || (/phone|t[ée]l[ée]phone|mobile|whatsapp/.test(f.key) && f.value.replace(/\D/g, "").length >= 8));
    if (!reachable) continue;
    const id = by.get("id") ?? by.get("lead_id");
    const formId = idOf(by.get("form_id"));
    rows.push({
      // Only Meta names the form or writes "l:". Another tool's "id" column must not pass for a Meta lead.
      externalId: formId || /^l:/i.test(id ?? "") ? idOf(id) : null,
      createdAt: dateOf(by.get("created_time") ?? by.get("created") ?? by.get("date")),
      campaignId: idOf(by.get("campaign_id")),
      adGroupId: idOf(by.get("adset_id")),
      adId: idOf(by.get("ad_id")),
      formId,
      fields,
    });
  }
  return { rows, skipped: data.length - rows.length };
}
