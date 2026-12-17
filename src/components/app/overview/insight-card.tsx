"use client";
import { ArrowUpRight, Lightbulb } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { FoldArt } from "@/components/brand/fold-art";
import { useT } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";

export type Insight = { value: string; title: string; body: string; href: string };

/** Rotates by itself until someone points at it, tabs into it or picks a card. */
export function InsightCard({ items }: { items: Insight[] }) {
  const t = useT();
  const [at, setAt] = useState(0);
  const [auto, setAuto] = useState(items.length > 1);
  const it = items[at] ?? items[0]!;
  return (
    <section className="group relative flex min-h-[400px] flex-col overflow-hidden rounded-xl bg-linear-to-br from-azure to-azure-dark p-7 text-white shadow-card" aria-label={t("insights.title")}>
      <FoldArt className="absolute -right-24 -top-20 h-[150%] w-auto" />
      {/* Keeps the text readable where the artwork runs behind it. */}
      <div className="absolute inset-0 bg-linear-to-t from-[#00264d] via-[#00366f]/80 to-transparent to-85%" />
      <span className="relative inline-flex h-10 items-center gap-2 self-start rounded-md bg-white/15 px-3.5 text-[13px] font-medium ring-1 ring-white/25 backdrop-blur-md"><Lightbulb className="size-4" />{t("insights.title")}</span>
      <div key={at} className="relative mt-auto" aria-live={auto ? "off" : "polite"}>
        <p className={cn("num animate-rise font-display font-medium leading-none tracking-[-0.04em]", it.value.length > 8 ? "text-[44px]" : "text-[72px]")}>{it.value}</p>
        <p className="mt-4 animate-rise text-balance font-display text-xl font-semibold leading-snug [animation-delay:70ms]">{it.title}</p>
        <p className="mt-2 animate-rise text-sm text-white/85 [animation-delay:130ms]">{it.body}</p>
        <Link href={it.href} className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-lime underline-offset-4 hover:underline">{t("insights.open")}<ArrowUpRight className="size-4" /></Link>
      </div>
      {items.length > 1 && (
        <div className="relative mt-5 flex gap-1.5">
          {items.map((x, i) => (
            <button key={x.title} type="button" aria-label={t("insights.show", { n: i + 1 })} aria-current={i === at} onClick={() => { setAt(i); setAuto(false); }} className="flex-1 py-2.5 focus-visible:outline-white">
              <span className="block h-1 overflow-hidden rounded-full bg-white/30">
                {i === at && (
                  <span
                    key={String(auto)}
                    onAnimationEnd={() => auto && !window.matchMedia("(prefers-reduced-motion: reduce)").matches && setAt((at + 1) % items.length)}
                    className={cn("block h-full origin-left rounded-full bg-white group-hover:[animation-play-state:paused] group-focus-within:[animation-play-state:paused]", auto && "animate-[grow-x_7s_linear_both]")}
                  />
                )}
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
