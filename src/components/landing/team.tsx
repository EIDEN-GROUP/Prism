"use client";
import { CalendarClock, PhoneCall } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Avatar } from "@/components/ui/misc";
import { fmtMoney, fmtNum } from "@/lib/format";
import { useT } from "@/lib/i18n/client";
import type { DictKey } from "@/lib/i18n/dict";
import { cn } from "@/lib/utils";
import { useInView } from "./use-in-view";

const arrivals = [
  { name: "Amina El Idrissi", what: "Excel Training", from: "META_ADS", to: "Youssef B." },
  { name: "Mehdi Tazi", what: "Event Hall", from: "META_ADS", to: "Salma A." },
  { name: "Sara Bennani", what: "Excel Training", from: "GOOGLE_ADS", to: "Karim R." },
];

/** Leads drop in from the top, then each one gets its owner. */
export function Arrivals() {
  const t = useT();
  const [ref, seen] = useInView<HTMLUListElement>(0.5);
  return (
    <ul ref={ref} className="space-y-2.5" aria-hidden>
      {arrivals.map((l, i) => {
        const delay = (arrivals.length - 1 - i) * 650;
        return (
          <li key={l.name} className={cn("flex items-center gap-3.5 rounded-lg bg-white p-4 shadow-rest transition-[opacity,translate] duration-700 ease-prism", seen ? "opacity-100" : "-translate-y-8 opacity-0")} style={{ transitionDelay: `${delay}ms` }}>
            <Avatar name={l.name} size={42} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-semibold">{l.name}</span>
              <span className="block truncate text-[13px] text-mute">{l.what}, {t(`provider.${l.from}` as DictKey)}</span>
            </span>
            <span className={cn("flex items-center gap-2 rounded-full bg-lime py-1 pl-1 pr-3 text-[13px] font-medium transition-[opacity,scale] duration-500 ease-prism max-sm:pr-1", seen ? "opacity-100" : "scale-50 opacity-0")} style={{ transitionDelay: `${delay + 480}ms` }}>
              <Avatar name={l.to} size={26} />
              <span className="max-sm:hidden">{t("land.t1to", { name: l.to })}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

const outcomes = ["ANSWERED", "NO_ANSWER", "BUSY", "CALLBACK_REQUESTED"] as const;

export function CallCard() {
  const t = useT();
  const [pick, setPick] = useState<(typeof outcomes)[number]>("CALLBACK_REQUESTED");
  const again = pick !== "ANSWERED";
  return (
    <div className="rounded-lg bg-white p-5 text-ink shadow-rest">
      <div className="flex items-center gap-3">
        <span className="relative flex size-11 items-center justify-center rounded-full bg-azure text-white"><span className="absolute inset-0 animate-pulse-ring rounded-full bg-azure/40" /><PhoneCall className="relative size-[18px]" /></span>
        <span><span className="block text-[15px] font-semibold">Mehdi Tazi</span><span className="text-[13px] text-mute">Event Hall</span></span>
      </div>
      <div className="mt-5 grid grid-cols-2 gap-2" role="group" aria-label={t("land.t2t")}>
        {outcomes.map((o) => (
          <button key={o} type="button" aria-pressed={pick === o} onClick={() => setPick(o)} className={cn("min-h-11 rounded-md px-3 py-2 text-[13px] font-medium transition-colors", pick === o ? "bg-ink text-white" : "bg-paper text-ink-2 hover:bg-paper-2")}>{t(`outcome.${o}` as DictKey)}</button>
        ))}
      </div>
      <div className={cn("grid transition-[grid-template-rows,opacity] duration-500 ease-prism", again ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")}>
        <div className="overflow-hidden">
          <p className="mt-3 flex items-center gap-2.5 rounded-md bg-lime px-4 py-3 text-sm"><CalendarClock className="size-4" /><span>{t("land.t2next")}</span><span className="ml-auto font-semibold">{t("land.t2when")}</span></p>
        </div>
      </div>
    </div>
  );
}

const ads = [
  { name: "Excel Training", spend: 1000, cpl: 33, cpc: 333 },
  { name: "Event Hall", spend: 2400, cpl: 48, cpc: 600 },
];

export function Compare() {
  const t = useT();
  const [ref, seen] = useInView<HTMLTableElement>(0.6);
  return (
    <table ref={ref} className="num w-full text-left">
      <thead>
        <tr className="text-[13px] text-mute [&>th]:pb-3 [&>th]:font-medium">
          <th scope="col">{t("land.t3c")}</th>
          <th scope="col" className="text-right max-sm:hidden">{t("land.v1")}</th>
          <th scope="col" className="text-right max-sm:hidden">{t("land.v2")}</th>
          <th scope="col" className="w-[48%] pl-6 sm:pl-10">{t("land.v4")}</th>
        </tr>
      </thead>
      <tbody>
        {ads.map((a, i) => (
          <tr key={a.name} className="border-t border-line [&>*]:py-5">
            <th scope="row" className="text-base font-semibold">{a.name}</th>
            <td className="text-right max-sm:hidden">{fmtNum(a.spend, t.locale)}</td>
            <td className="text-right max-sm:hidden">{a.cpl}</td>
            <td className="pl-6 sm:pl-10">
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1"><strong className="font-display text-xl font-semibold tracking-tight">{fmtMoney(a.cpc, "MAD", t.locale, true)}</strong>{i === 0 && <Badge tone="lime">{t("land.t3best")}</Badge>}</span>
              <span className="mt-2 block h-3 rounded-full bg-paper-2"><span className={cn("block h-full origin-left rounded-full hatch transition-[scale] duration-1000 ease-prism", i ? "bg-azure" : "bg-lime-dark")} style={{ width: `${(a.cpc / 600) * 100}%`, scale: seen ? "1 1" : "0 1", transitionDelay: `${i * 150}ms` }} /></span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
