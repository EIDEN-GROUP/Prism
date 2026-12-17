"use client";
import { useId, useState } from "react";
import { fmtDay, fmtMoney, fmtNum } from "@/lib/format";
import { useT } from "@/lib/i18n/client";

/** Daily values as steps: each day is a flat tread, so nobody reads a slope between two days. */
export function StepChart({ data, currency, label }: { data: { date: string; value: number }[]; currency?: string; label: string }) {
  const t = useT();
  const id = useId();
  const n = data.length;
  const max = Math.max(...data.map((d) => d.value), 1);
  const peak = data.findIndex((d) => d.value === max);
  const [hover, setHover] = useState<number | null>(null);
  const at = hover ?? Math.max(0, peak);
  const fmt = (v: number) => (currency ? fmtMoney(v, currency, t.locale) : fmtNum(v, t.locale));
  const y = (v: number) => 100 - (v / max) * 92;
  const steps = data.flatMap((d, i) => [[(i / n) * 100, y(d.value)], [((i + 1) / n) * 100, y(d.value)]] as const);
  const line = steps.map(([x, v], i) => `${i ? "L" : "M"}${x} ${v}`).join("");
  const area = `polygon(0 100%, ${steps.map(([x, v]) => `${x}% ${v}%`).join(", ")}, 100% 100%)`;
  const ticks = n > 2 ? [0, Math.floor((n - 1) / 2), n - 1] : data.map((_, i) => i);
  const cx = ((at + 0.5) / n) * 100;

  return (
    <div className="flex flex-1 flex-col px-6 pb-5 pt-12">
      <div
        className="relative min-h-40 flex-1 touch-pan-y border-b border-line-2"
        role="img"
        aria-labelledby={id}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setHover(Math.min(n - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * n))));
        }}
        onPointerLeave={() => setHover(null)}
      >
        <span id={id} className="sr-only">{`${label}. ${t("chart.peak")}: ${fmtDay(data[peak]?.date, t.locale)}, ${fmt(max)}`}</span>
        <div className="absolute inset-0 origin-bottom animate-grow-y" style={{ clipPath: area }}>
          <div className="size-full bg-[repeating-linear-gradient(90deg,rgb(11_111_138/0.2)_0_4px,transparent_4px_8px)] mask-b-from-20% mask-b-to-100%" />
        </div>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full animate-[reveal_1.1s_var(--ease-prism)_both] overflow-visible" aria-hidden>
          <path d={line} fill="none" stroke="var(--color-cyan)" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
        </svg>
        <span className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-cyan ring-4 ring-card transition-[left,top] duration-200" style={{ left: `${cx}%`, top: `${y(data[at]?.value ?? 0)}%` }} aria-hidden />
        <span
          className="num pointer-events-none absolute whitespace-nowrap rounded-full bg-white px-3 py-1.5 text-[12px] shadow-pop transition-[left,top,translate] duration-200"
          style={{ left: `${cx}%`, top: `calc(${y(data[at]?.value ?? 0)}% - 14px)`, translate: `-${Math.min(85, Math.max(15, cx))}% -100%` }}
          aria-hidden
        >
          <span className="text-mute">{fmtDay(data[at]?.date, t.locale)}</span> <span className="font-semibold">{fmt(data[at]?.value ?? 0)}</span>
        </span>
      </div>
      <div className="mt-3 flex justify-between text-[12px] text-mute" aria-hidden>{ticks.map((i) => <span key={i}>{fmtDay(data[i]?.date, t.locale)}</span>)}</div>
    </div>
  );
}
