import { cn } from "@/lib/utils";

const tones = {
  neutral: "bg-slate-soft text-slate",
  azure: "bg-azure-soft text-azure",
  amber: "bg-amber-soft text-amber",
  green: "bg-green-soft text-green",
  red: "bg-red-soft text-red",
  lime: "bg-lime text-lime-ink",
  cyan: "bg-cyan-soft text-cyan",
  violet: "bg-violet-soft text-violet",
} as const;
export type Tone = keyof typeof tones;

export function Badge({ tone = "neutral", dot, className, title, children }: { tone?: Tone; dot?: boolean; className?: string; title?: string; children: React.ReactNode }) {
  return (
    <span title={title} className={cn("inline-flex h-[22px] items-center gap-1.5 whitespace-nowrap rounded-full px-2 text-[12px] font-medium", tones[tone], className)}>
      {dot && <span className="size-1.5 rounded-full bg-current opacity-80" aria-hidden />}
      {children}
    </span>
  );
}
