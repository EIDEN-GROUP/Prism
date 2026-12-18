import { asc, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { auditLogs, customFields, teams, users } from "@/lib/db/schema";
import { requireSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { getT } from "@/lib/i18n/server";
import { PageHeader } from "@/components/ui/panel";
import { SettingsView } from "@/components/app/settings-view";
import { listMembers } from "@/server/members";

export const metadata = { title: "Settings" };

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const s = await requireSession();
  const t = await getT();
  const { tab } = await searchParams;
  const admin = can(s.role, "settings.manage");
  const [members, teamRows, fields, logs] = await Promise.all([
    admin ? listMembers(s.workspace.id, false) : Promise.resolve([]),
    admin ? db.select().from(teams).where(eq(teams.workspaceId, s.workspace.id)).orderBy(asc(teams.name)) : Promise.resolve([]),
    admin ? db.select().from(customFields).where(eq(customFields.workspaceId, s.workspace.id)).orderBy(asc(customFields.label)) : Promise.resolve([]),
    can(s.role, "audit.view")
      ? db
          .select({ id: auditLogs.id, action: auditLogs.action, entityType: auditLogs.entityType, entityId: auditLogs.entityId, meta: auditLogs.meta, ip: auditLogs.ip, createdAt: auditLogs.createdAt, user: users.name })
          .from(auditLogs)
          .leftJoin(users, eq(users.id, auditLogs.userId))
          .where(eq(auditLogs.workspaceId, s.workspace.id))
          .orderBy(desc(auditLogs.createdAt))
          .limit(150)
      : Promise.resolve([]),
  ]);
  return (
    <>
      <PageHeader title={t("settings.title")} />
      <SettingsView
        tab={tab ?? (admin ? "workspace" : "account")}
        admin={admin}
        isOwner={s.role === "OWNER"}
        me={s.user}
        workspace={{ name: s.workspace.name, timezone: s.workspace.timezone, currency: s.workspace.currency, settings: { ...s.workspace.settings, inboxHash: undefined } }}
        members={members}
        teams={teamRows.map((x) => ({ id: x.id, name: x.name }))}
        fields={fields.map((f) => ({ id: f.id, key: f.key, label: f.label }))}
        logs={logs}
      />
    </>
  );
}
