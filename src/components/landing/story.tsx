"use client";
import { Check, Phone } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Mark } from "@/components/brand/logo";
import { fmtMoney } from "@/lib/format";
import { useT } from "@/lib/i18n/client";
import { useCountUp } from "@/lib/use-count-up";
import { cn } from "@/lib/utils";

const PEOPLE = 30;
/** Which of the thirty buy. Scattered, because nobody can tell in advance. */
const BUYERS = new Set([7, 16, 23]);
const steps = [
  { title: "land.s1t", body: "land.s1b", label: "land.v1", value: 1000 },
  { title: "land.s2t", body: "land.s2b", label: "land.v2", value: 33 },
  { title: "land.s3t", body: "land.s3b", label: "land.v3", value: 30 },
  { title: "land.s4t", body: "land.s4b", label: "land.v4", value: 333 },
] as const;

/** One ad's budget, followed step by step: the picture stays put while the text scrolls past it. */
export function Story() {
  const t = useT();
  const [at, setAt] = useState(0);
  const list = useRef<HTMLOListElement>(null);

  useEffect(() => {
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setAt(Number((e.target as HTMLElement).dataset.step));
      },
      { rootMargin: "-45% 0px -45% 0px" },
    );
    list.current?.querySelectorAll("li").forEach((li) => io.observe(li));
    return () => io.disconnect();
  }, []);

  const value = useCountUp(steps[at]!.value, 600);
  return (
    <div className="grid gap-x-16 lg:grid-cols-[1.15fr_1fr]">
      <div className="sticky top-3 z-10 self-start lg:top-[12vh]" aria-hidden>
        <div className="relative overflow-hidden rounded-xl bg-card p-5 shadow-card sm:p-9">
          <div className="flex items-end justify-between gap-4">
            <div>
              <p key={at} className="animate-rise text-sm text-mute">{t(steps[at]!.label)}</p>
              <p className="num font-display text-[38px] font-semibold leading-none tracking-[-0.045em] sm:text-[64px]">{at === 2 ? `${value} / ${PEOPLE}` : fmtMoney(value, "MAD", t.locale, true)}</p>
            </div>
            <Mark className={cn("h-10 transition-[scale,opacity] duration-700 ease-prism sm:h-16", at === 3 ? "scale-100 opacity-100" : "scale-75 opacity-25")} />
          </div>
          <div className="relative mt-5 aspect-[10/4.2] sm:mt-10 sm:aspect-[10/6.2]">
            {/* The budget, before it has reached anybody */}
            <div className={cn("absolute inset-0 rounded-lg bg-azure transition-[clip-path,opacity] duration-700 ease-prism", at === 0 ? "opacity-100 [clip-path:inset(0_round_16px)]" : "opacity-0 [clip-path:inset(30%_round_16px)]")}>
              <div className="size-full rounded-lg hatch opacity-60" />
            </div>
            <div className="absolute inset-0 grid grid-cols-10 gap-1 sm:grid-cols-6 sm:gap-2.5 lg:grid-cols-6">
              {Array.from({ length: PEOPLE }, (_, i) => {
                const buys = BUYERS.has(i);
                return (
                  <span
                    key={i}
                    className={cn(
                      "flex items-center justify-center rounded-[6px] transition-[scale,opacity,background-color,color] duration-500 ease-prism sm:rounded-md",
                      at === 0 ? "scale-50 opacity-0" : "scale-100",
                      at === 1 && "bg-azure-soft text-azure/0 opacity-100",
                      at === 2 && "bg-azure text-white opacity-100",
                      at === 3 && (buys ? "scale-[1.06] bg-lime text-ink opacity-100 shadow-pop" : "bg-paper-2 text-transparent opacity-70"),
                    )}
                    style={{ transitionDelay: at === 3 ? (buys ? "350ms" : "0ms") : at ? `${(i * 37) % 420}ms` : "0ms" }}
                  >
                    {at === 3 ? <Check className="size-3.5 sm:size-6" strokeWidth={3} /> : <Phone className="size-3 sm:size-[18px]" />}
                  </span>
                );
              })}
            </div>
          </div>
        </div>
      </div>
      <ol ref={list}>
        {steps.map((s, i) => (
          <li key={s.title} data-step={i} className={cn("flex min-h-[62vh] flex-col justify-center transition-opacity duration-500 last:min-h-[70vh] lg:min-h-[76vh]", at === i ? "opacity-100" : "lg:opacity-30")}>
            <h3 className="text-balance text-[28px] font-bold leading-[1.1] tracking-[-0.03em] sm:text-[40px]">{t(s.title)}</h3>
            <p className="mt-4 max-w-[44ch] text-lg leading-relaxed text-ink-2">{t(s.body)}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}
