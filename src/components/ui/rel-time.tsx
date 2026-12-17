"use client";
import { fmtDateTime, fmtRelative } from "@/lib/format";
import { useT } from "@/lib/i18n/client";

/** Relative timestamps differ by a second between server and client render; that's expected. */
export function RelTime({ at, className, tz }: { at: Date | string; className?: string; tz?: string }) {
  const t = useT();
  return (
    <time dateTime={new Date(at).toISOString()} title={fmtDateTime(at, t.locale, tz)} className={className} suppressHydrationWarning>
      {fmtRelative(at, t.locale)}
    </time>
  );
}
