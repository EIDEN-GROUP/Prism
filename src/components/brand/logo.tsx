import { cn } from "@/lib/utils";
import { BRAND, FACETS, MARK_VIEWBOX } from "./geometry";

const fill = { ribbon: BRAND.azure, fold: BRAND.fold, arrow: BRAND.lime } as const;

export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox={MARK_VIEWBOX} className={cn("h-8 w-auto", className)} aria-hidden>
      {FACETS.map((f) => <polygon key={f.id} points={f.points} fill={fill[f.kind]} />)}
    </svg>
  );
}

export function Logo({ className, tone = "ink" }: { className?: string; tone?: "ink" | "white" }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5 font-display text-[22px] font-extrabold leading-none tracking-[-0.035em]", tone === "white" ? "text-white" : "text-ink", className)}>
      <Mark className="h-[1.45em]" />
      Prism
    </span>
  );
}
