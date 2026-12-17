import { and, asc, desc, eq, gte, lt } from "drizzle-orm";
import { db } from "@/lib/db";
import { calls, leads, tasks, users } from "@/lib/db/schema";
import { requireSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { getT } from "@/lib/i18n/server";
import { maskPhone } from "@/lib/utils";
import { PageHeader } from "@/components/ui/panel";
import { ActivitiesBoard } from "@/components/app/activities-board";

export const metadata = { title: "Calls & tasks" };

export default async function ActivitiesPage({ searchParams }: { searchParams: Promise<{ mine?: string }> }) {
  const s = await requireSession();
  const t = await getT();
  const sp = await searchParams;
  const all = can(s.role, "leads.viewAll");
  const mineOnly = !all || sp.mine === "1";
  const scopeTask = mineOnly ? eq(tasks.assigneeId, s.user.id) : undefined;
  const now = new Date();
  const endOfDay = new Date(now);
  endOfDay.setHours(23, 59, 59, 999);

  const taskSel = {
    id: tasks.id,
    title: tasks.title,
    kind: tasks.kind,
    dueAt: tasks.dueAt,
    leadId: tasks.leadId,
    leadName: leads.fullName,
    leadPhone: leads.phone,
    assignee: users.name,
  };
  const base = and(eq(tasks.workspaceId, s.workspace.id), eq(tasks.done, false), scopeTask);
  const [overdue, today, upcoming, recentCalls] = await Promise.all([
    db.select(taskSel).from(tasks).leftJoin(leads, eq(leads.id, tasks.leadId)).leftJoin(users, eq(users.id, tasks.assigneeId)).where(and(base, lt(tasks.dueAt, now))).orderBy(asc(tasks.dueAt)).limit(200),
    db.select(taskSel).from(tasks).leftJoin(leads, eq(leads.id, tasks.leadId)).leftJoin(users, eq(users.id, tasks.assigneeId)).where(and(base, gte(tasks.dueAt, now), lt(tasks.dueAt, endOfDay))).orderBy(asc(tasks.dueAt)).limit(200),
    db.select(taskSel).from(tasks).leftJoin(leads, eq(leads.id, tasks.leadId)).leftJoin(users, eq(users.id, tasks.assigneeId)).where(and(base, gte(tasks.dueAt, endOfDay))).orderBy(asc(tasks.dueAt)).limit(100),
    db
      .select({ id: calls.id, at: calls.startedAt, outcome: calls.outcome, durationSec: calls.durationSec, notes: calls.notes, leadId: calls.leadId, leadName: leads.fullName, user: users.name })
      .from(calls)
      .innerJoin(leads, eq(leads.id, calls.leadId))
      .leftJoin(users, eq(users.id, calls.userId))
      .where(and(eq(calls.workspaceId, s.workspace.id), mineOnly ? eq(calls.userId, s.user.id) : undefined, gte(calls.startedAt, new Date(now.getTime() - 14 * 86400_000))))
      .orderBy(desc(calls.startedAt))
      .limit(60),
  ]);

  const pii = can(s.role, "leads.viewPII");
  const mask = (rows: typeof overdue) => (pii ? rows : rows.map((r) => ({ ...r, leadPhone: maskPhone(r.leadPhone) })));

  return (
    <>
      <PageHeader title={t("activities.title")} />
      <ActivitiesBoard overdue={mask(overdue)} today={mask(today)} upcoming={mask(upcoming)} calls={recentCalls} canToggleMine={all} mine={mineOnly} timezone={s.workspace.timezone} />
    </>
  );
}
