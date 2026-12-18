"use client";
import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { fmtNum, fmtPct } from "@/lib/format";
import { useT } from "@/lib/i18n/client";
import type { DictKey } from "@/lib/i18n/dict";
import { useCountUp } from "@/lib/use-count-up";
import { cn } from "@/lib/utils";

export type Stage = { key: DictKey; value: number; /** Formatted cost per lead at this stage. */ cost?: string | null; /** Status of the leads that stopped just before it. */ before?: string };

/** A round axis: at most five steps above zero. */
export function niceTicks(max: number) {
  const raw = Math.max(1, max) / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw && Number.isInteger(s)) ?? Math.ceil(raw));
  return Array.from({ length: Math.ceil(max / step) + 1 || 2 }, (_, i) => i * step);
}

/** Index of the stage that loses the largest share of the one before it. */
export function biggestDrop(values: number[]) {
  let at = 1;
  let worst = -1;
  for (let i = 1; i < values.length; i++) {
    const lost = values[i - 1]! ? 1 - values[i]! / values[i - 1]! : -1;
    if (lost > worst) [worst, at] = [lost, i];
  }
  return at;
}

export function FunnelChart({ stages }: { stages: Stage[] }) {
  const t = useT();
  const worst = biggestDrop(stages.map((s) => s.value));
  const [at, setAt] = useState(worst);
  const ticks = niceTicks(stages[0]!.value);
  const top = ticks.at(-1) || 1;
  const cur = stages[at]!;
  const prev = at ? stages[at - 1]! : null;
  const lost = useCountUp(prev ? prev.value - cur.value : cur.value);
  const conv = prev?.value ? cur.value / prev.value : null;
  const name = (s: Stage) => t(s.key);
  const describe = (s: Stage, i: number) => `${name(s)}: ${fmtNum(s.value, t.locale)}${i && stages[i - 1]!.value ? `, ${fmtPct(s.value / stages[i - 1]!.value, t.locale, 0)} ${t("funnel.ofPrevious")}` : ""}`;

  return (
    <>
      {/* Wide screens: columns joined by slopes */}
      <div className="hidden grid-cols-[2.5rem_1fr] px-6 sm:grid">
        <div className="num relative mt-[76px] text-[12px] text-mute" aria-hidden>
          {ticks.map((v) => <span key={v} className="absolute -translate-y-1/2" style={{ bottom: `calc(${(v / top) * 100}% - 0.75em)` }}>{fmtNum(v, t.locale, v >= 10_000)}</span>)}
        </div>
        <div className="grid grid-cols-5">
          {stages.map((s, i) => {
            const on = i === at;
            const h = (s.value / top) * 100;
            const next = stages[i + 1];
            const won = i === stages.length - 1;
            return (
              <button
                key={s.key}
                type="button"
                aria-pressed={on}
                aria-label={describe(s, i)}
                onMouseEnter={() => setAt(i)}
                onFocus={() => setAt(i)}
                onClick={() => setAt(i)}
                className="group relative text-left outline-offset-[-2px]"
              >
                <span className={cn("absolute inset-0 border-l border-line-2/60 bg-linear-to-b from-transparent to-azure/18 transition-opacity duration-300", on ? "opacity-100" : "opacity-0")} />
                <span className="absolute inset-0 border-l border-line-2/60" />
                <span className="relative block h-[76px] px-3.5">
                  <span className={cn("block truncate text-[13px] transition-colors", on ? "font-medium text-ink" : "text-mute")}>{name(s)}</span>
                  <span className={cn("num block font-display text-[26px] font-medium leading-tight tracking-tight transition-colors", on ? "text-ink" : "text-mute/75")}>{fmtNum(s.value, t.locale, s.value >= 10_000)}</span>
                </span>
                <span className="relative flex h-[230px] items-end">
                  <span className="absolute left-0 z-10 flex w-[88%] justify-center transition-[bottom] duration-500" style={{ bottom: `calc(${h}% + 8px)` }}>
                    {on && conv != null ? (
                      <span className="num animate-pop whitespace-nowrap rounded-full bg-white/95 px-3 py-1.5 text-[12px] font-medium text-ink shadow-pop">{fmtPct(conv, t.locale, 0)} <span className="font-normal text-mute">{t("funnel.ofPrevious")}</span></span>
                    ) : (
                      <span className={cn("h-1.5 w-8 rounded-full", won ? "bg-lime-dark" : "bg-azure/45")} />
                    )}
                  </span>
                  <span className="flex h-full w-full origin-bottom animate-grow-y items-end" style={{ animationDelay: `${i * 90}ms` }}>
                    <span
                      className={cn("relative w-[88%] overflow-hidden transition-[height] duration-700", won ? "bg-linear-to-b from-lime-dark to-lime" : "bg-linear-to-b from-azure to-[#69a9e6]")}
                      style={{ height: `max(${h}%, 3px)` }}
                    >
                      <span className={cn("absolute inset-0 hatch transition-opacity duration-300", on && "opacity-0")} />
                      <span className={cn("absolute inset-0 bg-linear-to-tr from-[#2a7fd6] to-fold transition-opacity duration-300", on && !won ? "opacity-100" : "opacity-0")} />
                    </span>
                    {next && (
                      <span
                        className="w-[12%] bg-linear-to-r from-azure/35 to-azure/10"
                        style={{ height: `max(${h}%, 3px)`, clipPath: `polygon(0 0, 100% ${s.value ? Math.max(0, (1 - next.value / s.value) * 100) : 0}%, 100% 100%, 0 100%)` }}
                      />
                    )}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Phones: the same stages as rows */}
      <div className="space-y-1 px-4 pb-2 sm:hidden">
        {stages.map((s, i) => (
          <button key={s.key} type="button" aria-pressed={i === at} aria-label={describe(s, i)} onClick={() => setAt(i)} className={cn("block w-full rounded-md px-2 py-2 text-left transition-colors", i === at && "bg-azure-soft")}>
            <span className="flex items-baseline justify-between text-[13px]"><span>{name(s)}</span><span className="num font-display text-lg font-semibold">{fmtNum(s.value, t.locale)}</span></span>
            <span className="mt-1 block h-2.5 rounded-full bg-paper-2">
              <span className={cn("block h-full origin-left animate-grow-x rounded-full hatch", i === stages.length - 1 ? "bg-lime-dark" : "bg-azure")} style={{ width: `max(${(s.value / Math.max(1, stages[0]!.value)) * 100}%, 6px)`, animationDelay: `${i * 80}ms` }} />
            </span>
          </button>
        ))}
      </div>

      <div className="mx-2 mb-2 flex min-h-[76px] flex-wrap items-center justify-between gap-x-6 gap-y-2 rounded-[22px] bg-linear-to-r from-azure-soft to-[#cfe3f6] px-5 py-4 sm:mt-0" aria-live="polite">
        <p className="min-w-0 text-[15px] text-ink">
          {prev ? (
            <>
              <strong className="num font-semibold">{fmtNum(lost, t.locale)}</strong> {t("funnel.lost", { from: name(prev), to: name(cur) })}
              {at === worst && stages[0]!.value > 0 && <span className="text-ink-2"> {t("funnel.worst")}</span>}
            </>
          ) : (
            <><strong className="num font-semibold">{fmtNum(lost, t.locale)}</strong> {t("funnel.received")}</>
          )}
          {cur.cost && <span className="num block text-[13px] text-ink-2">{t("funnel.cost", { cost: cur.cost, stage: name(cur) })}</span>}
        </p>
        {cur.before && (
          <Link href={`/leads?status=${cur.before}`} className="inline-flex h-10 items-center gap-1.5 rounded-md bg-white px-4 text-[13px] font-medium shadow-rest transition-colors hover:text-azure">
            {t("funnel.open", { status: t(`status.${cur.before}` as DictKey) })}
            <ArrowUpRight className="size-4" />
          </Link>
        )}
      </div>
    </>
  );
}
