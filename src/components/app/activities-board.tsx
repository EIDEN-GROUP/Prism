"use client";
import { RelTime } from "@/components/ui/rel-time";
import { AnimatePresence, motion } from "framer-motion";
import { CheckCircle2, Phone } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/misc";
import { EmptyState, Panel } from "@/components/ui/panel";
import { fmtDateTime } from "@/lib/format";
import { useT } from "@/lib/i18n/client";
import type { DictKey } from "@/lib/i18n/dict";
import { cn } from "@/lib/utils";
import { completeTask } from "@/server/lead-actions";
import { useParamSetter } from "./filters";

type T = { id: string; title: string; kind: string; dueAt: Date; leadId: string | null; leadName: string | null; leadPhone: string | null; assignee: string | null };
type C = { id: string; at: Date; outcome: string; durationSec: number | null; notes: string | null; leadId: string; leadName: string; user: string | null };

export function ActivitiesBoard({ overdue, today, upcoming, calls, canToggleMine, mine, timezone }: { overdue: T[]; today: T[]; upcoming: T[]; calls: C[]; canToggleMine: boolean; mine: boolean; timezone: string }) {
  const t = useT();
  const router = useRouter();
  const { set } = useParamSetter();
  const [tab, setTab] = useState<"overdue" | "today" | "upcoming" | "calls">(overdue.length ? "overdue" : "today");
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [, start] = useTransition();
  const lists = { overdue, today, upcoming };
  const tabs = [
    ["overdue", t("activities.overdue"), overdue.length],
    ["today", t("activities.dueToday"), today.length],
    ["upcoming", t("activities.upcoming"), upcoming.length],
    ["calls", t("activities.recentCalls"), calls.length],
  ] as const;

  const complete = (id: string) => {
    setHidden((h) => new Set(h).add(id));
    start(async () => {
      const r = await completeTask(id);
      if (!r.ok) {
        toast.error(r.error);
        setHidden((h) => { const n = new Set(h); n.delete(id); return n; });
      } else toast.success(t("activities.completed"));
      router.refresh();
    });
  };

  const list = tab === "calls" ? [] : lists[tab].filter((x) => !hidden.has(x.id));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="scrollbar-thin -mx-4 flex max-w-[100vw] gap-1 overflow-x-auto px-4 sm:mx-0 sm:px-0" role="tablist">
          {tabs.map(([k, label, n]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn("relative flex h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-md px-3 text-[13px]", tab === k ? "text-ink" : "text-mute hover:text-ink")}>
              {tab === k && <motion.span layoutId="act-tab" className="absolute inset-0 rounded-md bg-card shadow-rest ring-1 ring-line" />}
              <span className="relative">{label}</span>
              <span className={cn("num relative rounded-full px-1.5 text-[11px] leading-[18px]", k === "overdue" && n > 0 ? "bg-red text-white" : "bg-paper-2 text-mute")}>{n}</span>
            </button>
          ))}
        </div>
        {canToggleMine && (
          <label className="flex items-center gap-2 text-[13px] text-ink-2">
            <input type="checkbox" className="size-4 accent-azure" checked={mine} onChange={(e) => set({ mine: e.target.checked ? "1" : null })} />
            {t("activities.mine")}
          </label>
        )}
      </div>

      <Panel className="overflow-hidden">
        {tab !== "calls" ? (
          list.length === 0 ? (
            <EmptyState icon={<CheckCircle2 className="size-6 text-green" />} title={t("activities.empty")} />
          ) : (
            <ul>
              <AnimatePresence initial={false}>
                {list.map((x) => (
                  <motion.li
                    key={x.id}
                    layout
                    exit={{ opacity: 0, x: 24, height: 0 }}
                    transition={{ duration: 0.22 }}
                    className="flex items-center gap-4 border-b border-line/70 px-5 py-3 last:border-0"
                  >
                    <Checkbox label={t("activities.markDone")} checked={hidden.has(x.id)} onChange={() => complete(x.id)} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="text-[13px] font-medium">{x.title}</span>
                        {x.kind === "CALLBACK" && <Badge tone="amber">{t("outcome.CALLBACK_REQUESTED")}</Badge>}
                      </div>
                      {x.leadId && <Link href={`/leads/${x.leadId}`} className="text-xs text-azure hover:underline">{x.leadName}</Link>}
                    </div>
                    {x.leadPhone && (
                      <a href={`tel:${x.leadPhone.replace(/[^\d+]/g, "")}`} className="num hidden items-center gap-1.5 text-[13px] text-ink-2 hover:text-azure sm:flex"><Phone className="size-3.5" />{x.leadPhone}</a>
                    )}
                    <span className="hidden w-32 truncate text-xs text-mute md:block">{x.assignee}</span>
                    <span className={cn("shrink-0 text-right text-xs sm:w-32", tab === "overdue" ? "font-medium text-red" : "text-mute")} title={fmtDateTime(x.dueAt, t.locale, timezone)}><RelTime at={x.dueAt} /></span>
                  </motion.li>
                ))}
              </AnimatePresence>
            </ul>
          )
        ) : calls.length === 0 ? (
          <EmptyState icon={<Phone className="size-6" />} title={t("activities.empty")} />
        ) : (
          <table className="w-full text-[13px]">
            <tbody>
              {calls.map((c) => (
                <tr key={c.id} className="border-b border-line/70 last:border-0">
                  <td className="px-5 py-2.5"><Link href={`/leads/${c.leadId}`} className="font-medium hover:text-azure">{c.leadName}</Link>{c.notes && <p className="max-w-md truncate text-xs text-mute">{c.notes}</p>}</td>
                  <td className="px-3 py-2.5"><Badge tone={c.outcome === "ANSWERED" ? "green" : c.outcome === "INVALID_NUMBER" ? "red" : "neutral"}>{t(`outcome.${c.outcome}` as DictKey)}</Badge></td>
                  <td className="num px-3 py-2.5 text-ink-2">{c.durationSec ? `${Math.round(c.durationSec / 60)} min` : "—"}</td>
                  <td className="px-3 py-2.5 text-ink-2">{c.user}</td>
                  <td className="px-5 py-2.5 text-right text-xs text-mute">{fmtDateTime(c.at, t.locale, timezone)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
    </div>
  );
}
