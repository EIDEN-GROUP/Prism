"use server";
import { and, desc, eq, ilike, isNull } from "drizzle-orm";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { campaigns, leads, notifications, users } from "@/lib/db/schema";
import { authorize, destroySession, getSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { LOCALE_COOKIE } from "@/lib/i18n/server";
import { run } from "./action";
import { leadScope } from "./queries";

export async function signOut() {
  await destroySession();
  redirect("/login");
}

export async function setLocale(locale: "en" | "fr") {
  if (locale !== "en" && locale !== "fr") return;
  (await cookies()).set(LOCALE_COOKIE, locale, { path: "/", maxAge: 365 * 86400, sameSite: "lax" });
  const s = await getSession();
  if (s) await db.update(users).set({ locale }).where(eq(users.id, s.user.id));
}

export async function markNotificationsRead(id?: string) {
  return run(async () => {
    const s = await authorize();
    await db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(notifications.userId, s.user.id),
          eq(notifications.workspaceId, s.workspace.id),
          isNull(notifications.readAt),
          id ? eq(notifications.id, id) : undefined,
        ),
      );
  });
}

/** Names only: searching by phone or email here would let a viewer confirm masked details. */
export async function quickSearch(q: string) {
  return run(async () => {
    const s = await authorize();
    const term = String(q).trim().slice(0, 60);
    if (term.length < 2) return [];
    const like = `%${term.replace(/[%_\\]/g, (m) => "\\" + m)}%`;
    const [l, c] = await Promise.all([
      db.select({ id: leads.id, name: leads.fullName, hint: leads.productInterest }).from(leads).where(and(leadScope(s), ilike(leads.fullName, like))).orderBy(desc(leads.submittedAt)).limit(5),
      can(s.role, "campaigns.view")
        ? db.select({ id: campaigns.id, name: campaigns.name }).from(campaigns).where(and(eq(campaigns.workspaceId, s.workspace.id), ilike(campaigns.name, like))).limit(3)
        : [],
    ]);
    return [
      ...l.map((x) => ({ href: `/leads/${x.id}`, name: x.name || "—", hint: x.hint, kind: "lead" as const })),
      ...c.map((x) => ({ href: `/campaigns/${x.id}`, name: x.name, hint: null, kind: "campaign" as const })),
    ];
  });
}
