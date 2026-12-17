"use client";
import { Bell, Check, Languages, LogOut, Settings, UserRound } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";
import { Logo } from "@/components/brand/logo";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { Avatar } from "@/components/ui/misc";
import { RelTime } from "@/components/ui/rel-time";
import { useT } from "@/lib/i18n/client";
import type { DictKey } from "@/lib/i18n/dict";
import { cn } from "@/lib/utils";
import { markNotificationsRead, setLocale, signOut } from "@/server/shell-actions";
import { Command } from "./command";
import { TopNav, type NavItem } from "./nav";

type Notif = { id: string; title: string; body: string | null; href: string | null; readAt: Date | null; createdAt: Date };

export function Header({ items, user, role, workspace, notifications }: { items: NavItem[]; user: { name: string; email: string }; role: string; workspace: string; notifications: Notif[] }) {
  const t = useT();
  const router = useRouter();
  const [pending, start] = useTransition();
  const unread = notifications.filter((n) => !n.readAt).length;

  // Keep notifications fresh without a socket, but not in a tab nobody is looking at.
  useEffect(() => {
    const id = setInterval(() => document.visibilityState === "visible" && router.refresh(), 60_000);
    return () => clearInterval(id);
  }, [router]);

  return (
    <header className="sticky top-0 z-30 bg-paper/80 backdrop-blur-xl">
      <div className="mx-auto flex h-[76px] w-full max-w-[1480px] items-center justify-between gap-4 px-4 md:px-8">
        <Link href="/overview" aria-label={t("app.name")} className="lg:min-w-28 xl:min-w-40"><Logo /></Link>
        <TopNav items={items} />
        <div className="flex items-center justify-end gap-2 lg:min-w-28 xl:min-w-40">
          <Command items={[...items, { href: "/settings", key: "nav.settings", icon: "Settings" }]} />

          <Menu>
            <MenuTrigger className="relative flex size-11 items-center justify-center rounded-full text-ink ring-1 ring-line-2/70 transition-colors hover:bg-white" aria-label={unread ? `${t("nav.notifications")} (${unread})` : t("nav.notifications")}>
              <Bell className="size-[18px]" />
              {unread > 0 && <span key={unread} className="absolute right-3 top-2.5 size-2.5 animate-pop rounded-full bg-red ring-2 ring-paper" />}
            </MenuTrigger>
            <MenuContent className="w-[min(22rem,calc(100vw-1.5rem))] p-0">
              <div className="flex items-center justify-between border-b border-line px-4 py-3">
                <span className="font-display text-sm font-semibold">{t("nav.notifications")}</span>
                {unread > 0 && (
                  <MenuItem className="px-2 py-1 text-xs text-azure" onSelect={() => start(async () => { await markNotificationsRead(); router.refresh(); })}>
                    {t("nav.markAllRead")}
                  </MenuItem>
                )}
              </div>
              <div className="scrollbar-thin max-h-96 overflow-y-auto p-1.5">
                {notifications.length === 0 && <p className="px-3 py-8 text-center text-[13px] text-mute">{t("nav.noNotifications")}</p>}
                {notifications.map((n) => (
                  <MenuItem
                    key={n.id}
                    className="items-start py-2"
                    onSelect={() =>
                      start(async () => {
                        if (!n.readAt) await markNotificationsRead(n.id);
                        if (n.href) router.push(n.href);
                        router.refresh();
                      })
                    }
                  >
                    <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.readAt ? "bg-transparent" : "bg-azure")} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium text-ink">{n.title}</span>
                      {n.body && <span className="block truncate text-xs text-mute">{n.body}</span>}
                      <span className="block text-[11px] text-mute"><RelTime at={n.createdAt} /></span>
                    </span>
                  </MenuItem>
                ))}
              </div>
            </MenuContent>
          </Menu>

          <Menu>
            <MenuTrigger className="rounded-full p-0.5 ring-2 ring-azure transition-shadow hover:ring-4 hover:ring-azure/30" aria-label={user.name}>
              <Avatar name={user.name} size={38} />
            </MenuTrigger>
            <MenuContent className="min-w-60">
              <div className="px-2.5 pb-2 pt-1.5">
                <div className="font-medium">{user.name}</div>
                <div className="truncate text-xs text-mute">{user.email}</div>
                <div className="mt-1 text-xs text-mute">{t(`role.${role}` as DictKey)}, {workspace}</div>
              </div>
              <MenuSeparator />
              <MenuItem asChild><Link href="/settings?tab=account"><UserRound className="size-4 text-mute" />{t("settings.myAccount")}</Link></MenuItem>
              <MenuItem asChild><Link href="/settings"><Settings className="size-4 text-mute" />{t("nav.settings")}</Link></MenuItem>
              <MenuSeparator />
              <MenuLabel className="flex items-center gap-2"><Languages className="size-3.5" />{t("nav.language")}</MenuLabel>
              {(["en", "fr"] as const).map((l) => (
                <MenuItem key={l} onSelect={() => start(async () => { await setLocale(l); router.refresh(); })}>
                  <span className="flex-1">{l === "en" ? "English" : "Français"}</span>
                  {t.locale === l && <Check className="size-4 text-azure" />}
                </MenuItem>
              ))}
              <MenuSeparator />
              <MenuItem onSelect={() => start(() => signOut())} disabled={pending}><LogOut className="size-4 text-mute" />{t("nav.signOut")}</MenuItem>
            </MenuContent>
          </Menu>
        </div>
      </div>
    </header>
  );
}
