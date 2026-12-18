import { and, desc, eq, isNull, lt, count } from "drizzle-orm";
import { db } from "@/lib/db";
import { notifications, tasks } from "@/lib/db/schema";
import { requireSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { MotionConfig } from "@/components/ui/motion";
import { LiveUpdates } from "@/components/app/live-updates";
import { Header } from "@/components/app/header";
import { TabBar, type NavItem } from "@/components/app/nav";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const s = await requireSession();
  const [notifs, [overdue]] = await Promise.all([
    db
      .select()
      .from(notifications)
      .where(and(eq(notifications.userId, s.user.id), eq(notifications.workspaceId, s.workspace.id)))
      .orderBy(isNull(notifications.readAt), desc(notifications.createdAt))
      .limit(20),
    db
      .select({ n: count() })
      .from(tasks)
      .where(
        and(
          eq(tasks.workspaceId, s.workspace.id),
          eq(tasks.assigneeId, s.user.id),
          eq(tasks.done, false),
          lt(tasks.dueAt, new Date()),
        ),
      ),
  ]);
  notifs.sort((a, b) => Number(!!a.readAt) - Number(!!b.readAt) || +b.createdAt - +a.createdAt);

  const items: NavItem[] = [
    { href: "/overview", key: "nav.overview", icon: "LayoutDashboard" },
    { href: "/leads", key: "nav.leads", icon: "Users" },
    ...(can(s.role, "campaigns.view") ? [{ href: "/campaigns", key: "nav.campaigns", icon: "Megaphone" } as NavItem] : []),
    { href: "/activities", key: "nav.activities", icon: "PhoneCall", badge: overdue?.n || undefined },
    ...(can(s.role, "team.view") ? [{ href: "/team", key: "nav.team", icon: "UsersRound" } as NavItem] : []),
    ...(can(s.role, "analytics.view") ? [{ href: "/analytics", key: "nav.analytics", icon: "BarChart3" } as NavItem] : []),
    ...(can(s.role, "integrations.view") ? [{ href: "/integrations", key: "nav.integrations", icon: "Cable" } as NavItem] : []),
  ];

  return (
    <MotionConfig reducedMotion="user">
      <LiveUpdates />
      <Header items={items} user={s.user} role={s.role} workspace={s.workspace.name} notifications={notifs} />
      <main className="mx-auto w-full max-w-[1480px] px-4 pb-28 pt-5 md:px-8 lg:pb-12">{children}</main>
      <TabBar items={[...items, { href: "/settings", key: "nav.settings", icon: "Settings" }]} />
    </MotionConfig>
  );
}
