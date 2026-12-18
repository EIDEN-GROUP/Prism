"use client";
import { motion } from "framer-motion";
import { BarChart3, Cable, Ellipsis, LayoutDashboard, Megaphone, PhoneCall, Settings, Users, UsersRound } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { useT } from "@/lib/i18n/client";
import type { DictKey } from "@/lib/i18n/dict";
import { cn } from "@/lib/utils";

export const icons = { LayoutDashboard, Users, Megaphone, PhoneCall, UsersRound, BarChart3, Cable, Settings };
export type NavItem = { href: string; key: DictKey; icon: keyof typeof icons; badge?: number };

const spring = { type: "spring", stiffness: 420, damping: 36 } as const;

export function TopNav({ items }: { items: NavItem[] }) {
  const path = usePathname();
  const t = useT();
  return (
    <nav className="hidden items-center lg:flex" aria-label={t("nav.main")}>
      {items.map((it) => {
        const active = path.startsWith(it.href);
        return (
          <Link
            key={it.href}
            href={it.href}
            aria-current={active ? "page" : undefined}
            className={cn("relative flex h-11 items-center gap-1.5 rounded-lg px-3 text-[13.5px] transition-colors xl:px-4", active ? "font-medium text-white" : "text-ink hover:text-azure")}
          >
            {active && (
              <motion.span
                layoutId="nav-pill"
                transition={spring}
                className="absolute inset-0 rounded-lg bg-linear-to-b from-[#173a5e] to-ink shadow-[inset_0_1px_0_rgb(255_255_255/0.16),0_6px_14px_-6px_rgb(10_37_64/0.6)]"
              />
            )}
            <span className="relative whitespace-nowrap">{t(it.key)}</span>
            {it.badge ? <span className={cn("num relative rounded-full px-1.5 text-[11px] font-semibold leading-[18px]", active ? "bg-lime text-ink" : "bg-red text-white")}>{it.badge > 99 ? "99+" : it.badge}</span> : null}
          </Link>
        );
      })}
    </nav>
  );
}

/** Phone and tablet: four destinations and the rest behind "More", within thumb reach. */
export function TabBar({ items }: { items: NavItem[] }) {
  const path = usePathname();
  const t = useT();
  const main = items.slice(0, 4);
  const rest = items.slice(4);
  const tab = "relative flex h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg text-[11px] font-medium";
  const restActive = rest.some((i) => path.startsWith(i.href));
  return (
    <nav className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-30 mx-auto flex max-w-md gap-1 rounded-[22px] bg-card/90 p-1.5 shadow-pop backdrop-blur-xl lg:hidden" aria-label={t("nav.main")}>
      {main.map((it) => {
        const active = path.startsWith(it.href);
        const Icon = icons[it.icon];
        return (
          <Link key={it.href} href={it.href} aria-current={active ? "page" : undefined} className={cn(tab, active ? "text-ink" : "text-mute")}>
            {active && <motion.span layoutId="tab-pill" transition={spring} className="absolute inset-0 rounded-lg bg-lime" />}
            <Icon className="relative size-5" strokeWidth={1.8} />
            <span className="relative max-w-full truncate px-1">{t(it.key.replace("nav.", "nav.short.") as DictKey)}</span>
            {it.badge ? <span className="absolute right-2 top-1.5 size-2 rounded-full bg-red" /> : null}
          </Link>
        );
      })}
      {rest.length > 0 && (
        <Menu>
          <MenuTrigger className={cn(tab, restActive ? "bg-lime text-ink" : "text-mute")}>
            <Ellipsis className="size-5" strokeWidth={1.8} />
            {t("nav.more")}
          </MenuTrigger>
          <MenuContent side="top" className="mb-2 min-w-52">
            {rest.map((it) => {
              const Icon = icons[it.icon];
              return (
                <MenuItem key={it.href} asChild className="h-11 text-sm">
                  <Link href={it.href}><Icon className="size-4 text-mute" />{t(it.key)}</Link>
                </MenuItem>
              );
            })}
          </MenuContent>
        </Menu>
      )}
    </nav>
  );
}
