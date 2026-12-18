"use client";
import { motion, useReducedMotion } from "framer-motion";
import { fmtMoney, fmtNum, fmtPct } from "@/lib/format";
import { useT } from "@/lib/i18n/client";

export function FunnelBars({ steps, spend, currency }: { steps: { label: string; value: number }[]; spend: number | null; currency: string }) {
  const t = useT();
  const reduce = useReducedMotion();
  const max = Math.max(1, steps[0]?.value ?? 1);
  return (
    <ol className="space-y-3">
      {steps.map((s, i) => {
        const prev = i ? steps[i - 1]!.value : null;
        const last = i === steps.length - 1;
        return (
          <li key={s.label} className="grid grid-cols-[1fr_auto] sm:grid-cols-[110px_1fr_190px] items-center gap-3 text-[13px]">
            <span className="text-ink-2">{s.label}</span>
            <div className="h-7 rounded-md bg-paper-2 max-sm:order-last max-sm:col-span-2">
              <motion.div
                className={last ? "h-full rounded-md bg-lime" : "h-full rounded-md bg-azure"}
                style={{ opacity: last ? 1 : 1 - i * 0.15 }}
                initial={reduce ? false : { width: 0 }}
                animate={{ width: `${Math.max(1.5, (s.value / max) * 100)}%` }}
                transition={{ delay: i * 0.08, duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
              />
            </div>
            <span className="num whitespace-nowrap text-right">
              <span className="font-medium">{fmtNum(s.value, t.locale)}</span>
              <span className="ml-2 text-xs text-mute">{prev != null ? fmtPct(prev ? s.value / prev : null, t.locale, 0) : `${fmtMoney(spend ? spend / Math.max(1, s.value) : null, currency, t.locale)} / ${s.label.toLowerCase()}`}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}
