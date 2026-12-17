import type { Locale } from "./i18n/dict";

const tag = (l: Locale) => (l === "fr" ? "fr-MA" : "en-GB");

export function fmtMoney(v: number | null | undefined, currency = "MAD", locale: Locale = "en", compact = false) {
  if (v == null || !Number.isFinite(v)) return "—";
  const useCompact = compact && Math.abs(v) >= 10000;
  return new Intl.NumberFormat(tag(locale), {
    style: "currency",
    currency,
    maximumFractionDigits: useCompact ? 1 : compact || Math.abs(v) >= 100 ? 0 : 2,
    notation: useCompact ? "compact" : "standard",
  }).format(v);
}
/** One amount per currency, e.g. "€1,000 + MAD 500". */
export function fmtSpend(t: { spendBy: { currency: string; spend: number }[]; currency: string | null }, locale: Locale = "en", compact = false) {
  if (!t.spendBy.length) return fmtMoney(0, t.currency ?? undefined, locale, compact);
  return t.spendBy.map((x) => fmtMoney(x.spend, x.currency, locale, compact)).join(" + ");
}
export function fmtNum(v: number | null | undefined, locale: Locale = "en", compact = false) {
  if (v == null || !Number.isFinite(v)) return "—";
  return new Intl.NumberFormat(tag(locale), { notation: compact ? "compact" : "standard", maximumFractionDigits: 1 }).format(v);
}
export function fmtPct(v: number | null | undefined, locale: Locale = "en", digits = 1) {
  if (v == null || !Number.isFinite(v)) return "—";
  return new Intl.NumberFormat(tag(locale), { style: "percent", maximumFractionDigits: digits }).format(v);
}
export function fmtDate(d: Date | string | null | undefined, locale: Locale = "en", tz = "Africa/Casablanca") {
  if (!d) return "—";
  return new Intl.DateTimeFormat(tag(locale), { day: "numeric", month: "short", year: "numeric", timeZone: tz }).format(new Date(d));
}
/** "12 Dec" for a calendar day (YYYY-MM-DD), which has no time zone. */
export function fmtDay(d: string | undefined, locale: Locale = "en") {
  return d ? new Intl.DateTimeFormat(tag(locale), { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(d + "T12:00:00Z")) : "—";
}
export function fmtDateTime(d: Date | string | null | undefined, locale: Locale = "en", tz = "Africa/Casablanca") {
  if (!d) return "—";
  return new Intl.DateTimeFormat(tag(locale), {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: tz,
  }).format(new Date(d));
}
export function fmtRelative(d: Date | string | null | undefined, locale: Locale = "en") {
  if (!d) return "—";
  const diff = (new Date(d).getTime() - Date.now()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(tag(locale), { numeric: "auto" });
  const abs = Math.abs(diff);
  if (abs < 60) return rtf.format(Math.round(diff), "second");
  if (abs < 3600) return rtf.format(Math.round(diff / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), "hour");
  if (abs < 86400 * 30) return rtf.format(Math.round(diff / 86400), "day");
  return fmtDate(d, locale);
}
export function fmtDuration(minutes: number | null | undefined, locale: Locale = "en") {
  if (minutes == null || !Number.isFinite(minutes)) return "—";
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const h = minutes / 60;
  if (h < 48) return `${h.toFixed(1)} h`;
  return `${(h / 24).toFixed(1)} ${locale === "fr" ? "j" : "d"}`;
}
