import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/utils";

export function Kpi({
  label,
  value,
  delta,
  goodWhenUp = true,
  hint,
  deltaLabel,
}: {
  label: string;
  value: string;
  delta?: number | null;
  goodWhenUp?: boolean;
  hint?: string;
  deltaLabel?: string;
}) {
  const has = delta != null && Number.isFinite(delta);
  const up = has && delta! > 0.0005;
  const down = has && delta! < -0.0005;
  const good = (up && goodWhenUp) || (down && !goodWhenUp);
  const bad = (down && goodWhenUp) || (up && !goodWhenUp);
  return (
    <div className="min-w-0 px-6 py-5" title={hint}>
      <div className="truncate text-[13px] text-mute">{label}</div>
      {/* Long values (spend in two currencies) wrap: cutting one off would hide money. */}
      <div className={cn("num mt-1 font-display font-semibold text-ink", value.length > 14 ? "text-base leading-tight" : "truncate text-[21px] leading-none sm:text-[26px]")}>{value}</div>
      <div className="mt-2 h-4 text-xs">
        {has && (
          <span className={cn("inline-flex items-center gap-0.5 font-medium", good ? "text-green" : bad ? "text-red" : "text-mute")} title={deltaLabel}>
            {up ? <ArrowUpRight className="size-3.5" /> : down ? <ArrowDownRight className="size-3.5" /> : null}
            {Math.abs(delta! * 100).toFixed(1)}%
          </span>
        )}
      </div>
    </div>
  );
}

export function KpiRow({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-line shadow-card sm:grid-cols-3 lg:flex [&>*]:flex-1 [&>*]:bg-card max-lg:[&>*:last-child:nth-child(odd)]:max-sm:col-span-2", className)}>
      {children}
    </div>
  );
}
