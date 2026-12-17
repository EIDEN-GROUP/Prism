"use client";
import { motion } from "framer-motion";
import { EyeOff } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Avatar } from "@/components/ui/misc";
import { useT } from "@/lib/i18n/client";
import type { DictKey } from "@/lib/i18n/dict";
import { cn, maskEmail, maskPhone } from "@/lib/utils";

const phone = "+212 612 34 56 48";
const email = "amina@example.com";
const roles = [
  { id: "Owner", cost: "MAD 333", leads: "land.rAll" },
  { id: "Agent", cost: null, leads: "land.rOwn" },
  { id: "Viewer", cost: "MAD 333", leads: "land.rAll" },
] as const;

/** The masking here is the function the app itself uses. */
export function Roles() {
  const t = useT();
  const [at, setAt] = useState(0);
  const role = roles[at]!;
  const masked = role.id === "Viewer";
  const rows: [DictKey, string | null, boolean?][] = [
    ["land.rPhone", masked ? maskPhone(phone) : phone, masked],
    ["land.rEmail", masked ? maskEmail(email) : email, masked],
    ["land.rCost", role.cost],
    ["land.rLeads", t(role.leads)],
  ];
  return (
    <div className="grid items-center gap-10 lg:grid-cols-2 lg:gap-16">
      <div>
        <h2 className="text-balance text-[34px] font-bold leading-[1.05] tracking-[-0.035em] sm:text-[52px]">{t("land.rolesTitle")}</h2>
        <p className="mt-5 max-w-[46ch] text-lg leading-relaxed text-white/80">{t("land.rolesBody")}</p>
        <div className="mt-9 inline-flex rounded-lg bg-white/10 p-1.5" role="group" aria-label={t("land.navRoles")}>
          {roles.map((r, i) => (
            <button key={r.id} type="button" aria-pressed={i === at} onClick={() => setAt(i)} className={cn("relative h-11 rounded-md px-4 text-[15px] font-medium transition-colors focus-visible:outline-lime sm:px-6", i === at ? "text-ink" : "text-white/85 hover:text-white")}>
              {i === at && <motion.span layoutId="role-pill" transition={{ type: "spring", stiffness: 380, damping: 34 }} className="absolute inset-0 rounded-md bg-lime" />}
              <span className="relative">{t(`land.r${r.id}` as DictKey)}</span>
            </button>
          ))}
        </div>
        <p key={at} className="mt-5 min-h-12 max-w-[46ch] animate-rise text-base text-white/80" aria-live="polite">{t(`land.r${role.id}B` as DictKey)}</p>
      </div>
      <div className="rounded-xl bg-card p-6 text-ink shadow-pop sm:p-8">
        <div className="flex items-center gap-4 border-b border-line pb-6">
          <Avatar name="Amina El Idrissi" size={52} />
          <div className="min-w-0 flex-1"><p className="truncate font-display text-xl font-semibold">Amina El Idrissi</p><p className="text-sm text-mute">Excel Training</p></div>
          <Badge tone="lime" dot>{t("status.WON")}</Badge>
        </div>
        <dl>
          {rows.map(([k, v, hidden], i) => (
            <div key={k} className="flex min-h-14 items-center justify-between gap-4 border-b border-line/70 last:border-0">
              <dt className="text-[15px] text-mute">{t(k)}</dt>
              <dd key={`${at}-${v}`} className={cn("num flex animate-rise items-center gap-2 text-[15px] font-medium", !v && "font-normal text-mute")} style={{ animationDelay: `${i * 45}ms` }}>
                {hidden && <EyeOff className="size-4 text-mute" aria-hidden />}
                {v ?? t("land.rHidden")}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
