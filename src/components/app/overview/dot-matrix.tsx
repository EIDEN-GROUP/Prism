import { cn } from "@/lib/utils";

/** Splits a daily series into at most `size` even runs of days. */
export function bucket(data: { date: string; value: number }[], size = 14) {
  const step = Math.ceil(data.length / size) || 1;
  const out: { from: string; to: string; value: number }[] = [];
  // Counted from the end, so the last bucket is always complete.
  for (let end = data.length; end > 0; end -= step) {
    const part = data.slice(Math.max(0, end - step), end);
    out.unshift({ from: part[0]!.date, to: part.at(-1)!.date, value: part.reduce((n, d) => n + d.value, 0) });
  }
  return out;
}

const ROWS = 5;
const tones = { azure: ["bg-azure/35", "bg-azure"], lime: ["bg-lime-dark", "bg-lime-ink"] } as const;

/** Stacks of dots, tallest for the busiest days. Decorative: the caller states the figures in text. */
export function DotMatrix({ values, tone }: { values: number[]; tone: keyof typeof tones }) {
  const max = Math.max(...values);
  const peak = values.indexOf(max);
  const [soft, solid] = tones[tone];
  return (
    <div className="flex h-[70px] items-end gap-[5px]" aria-hidden>
      {values.map((v, i) => (
        <div key={i} className="flex flex-col-reverse gap-[4px]">
          {Array.from({ length: v > 0 ? Math.max(1, Math.round((v / max) * ROWS)) : 1 }, (_, row) => (
            <span
              key={row}
              className={cn("size-[10px] animate-pop rounded-[3.5px]", v === 0 ? "bg-paper-2" : i === peak ? solid : soft)}
              style={{ animationDelay: `${i * 35 + row * 55}ms` }}
            />
          ))}
        </div>
      ))}
    </div>
  );
}
