import { and, asc, desc, eq } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { db } from "@/lib/db";
import { activities, adAccounts, adGroups, ads, campaigns, customFields, leadAnswers, leadForms, leads, notes, tasks, users } from "@/lib/db/schema";
import { requireSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { maskEmail, maskPhone } from "@/lib/utils";
import { verified } from "@/lib/leads/verified";
import { LeadProfile } from "@/components/app/lead-profile";
import { listMembers } from "@/server/members";

export const metadata = { title: "Lead" };

export default async function LeadPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requireSession();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [lead] = await db.select().from(leads).where(and(eq(leads.id, id), eq(leads.workspaceId, s.workspace.id)));
  if (!lead) notFound();
  if (lead.mergedIntoId) redirect(`/leads/${lead.mergedIntoId}?merged=1`);
  if (!can(s.role, "leads.viewAll") && lead.ownerId !== s.user.id) notFound();

  const [[match], answers, openTasks, acts, noteRows, members, fields, attribution] = await Promise.all([
    db.select({ verified }).from(leads).where(eq(leads.id, id)),
    db.select().from(leadAnswers).where(eq(leadAnswers.leadId, id)).orderBy(asc(leadAnswers.label)),
    db
      .select({ id: tasks.id, title: tasks.title, dueAt: tasks.dueAt, kind: tasks.kind, done: tasks.done, assignee: users.name })
      .from(tasks)
      .leftJoin(users, eq(users.id, tasks.assigneeId))
      .where(and(eq(tasks.leadId, id), eq(tasks.done, false)))
      .orderBy(asc(tasks.dueAt)),
    db
      .select({ id: activities.id, type: activities.type, data: activities.data, createdAt: activities.createdAt, user: users.name })
      .from(activities)
      .leftJoin(users, eq(users.id, activities.userId))
      .where(eq(activities.leadId, id))
      .orderBy(desc(activities.createdAt))
      .limit(200),
    db
      .select({ id: notes.id, body: notes.body, createdAt: notes.createdAt, user: users.name })
      .from(notes)
      .leftJoin(users, eq(users.id, notes.userId))
      .where(eq(notes.leadId, id))
      .orderBy(desc(notes.createdAt)),
    listMembers(s.workspace.id),
    db.select().from(customFields).where(eq(customFields.workspaceId, s.workspace.id)).orderBy(asc(customFields.label)),
    Promise.all([
      lead.campaignId ? db.select({ id: campaigns.id, name: campaigns.name }).from(campaigns).where(eq(campaigns.id, lead.campaignId)) : [],
      lead.adGroupId ? db.select({ name: adGroups.name }).from(adGroups).where(eq(adGroups.id, lead.adGroupId)) : [],
      lead.adId ? db.select({ name: ads.name }).from(ads).where(eq(ads.id, lead.adId)) : [],
      lead.formId ? db.select({ name: leadForms.name }).from(leadForms).where(eq(leadForms.id, lead.formId)) : [],
      lead.adAccountId ? db.select({ name: adAccounts.name }).from(adAccounts).where(eq(adAccounts.id, lead.adAccountId)) : [],
    ]),
  ]);
  const [[camp], [group], [ad], [form], [account]] = attribution;
  const memberName = new Map(members.map((m) => [m.id, m.name]));

  const timeline = [
    ...acts.map((a) => ({
      id: a.id,
      kind: a.type,
      at: a.createdAt,
      user: a.user,
      data: {
        ...a.data,
        toName: a.type === "assigned" && typeof a.data.to === "string" ? memberName.get(a.data.to) ?? null : undefined,
      } as Record<string, unknown>,
    })),
    ...noteRows.map((n) => ({ id: n.id, kind: "note", at: n.createdAt, user: n.user, data: { body: n.body } as Record<string, unknown> })),
  ].sort((a, b) => +b.at - +a.at);

  const pii = can(s.role, "leads.viewPII");
  return (
    <LeadProfile
      lead={{
        // Listed one by one: everything here reaches the browser, and the row also holds unmasked copies.
        id: lead.id,
        fullName: lead.fullName,
        city: lead.city,
        productInterest: lead.productInterest,
        source: lead.source,
        verified: match?.verified ?? false,
        status: lead.status,
        outcome: lead.outcome,
        priority: lead.priority,
        ownerId: lead.ownerId,
        tags: lead.tags,
        submittedAt: lead.submittedAt,
        firstContactedAt: lead.firstContactedAt,
        convertedAt: lead.convertedAt,
        lostReason: lead.lostReason,
        externalLeadId: lead.externalLeadId,
        customFields: lead.customFields,
        phone: pii ? lead.phone : maskPhone(lead.phone),
        email: pii ? lead.email : maskEmail(lead.email),
        rawPayload: can(s.role, "leads.rawPayload") ? lead.rawPayload : null,
        dealValue: lead.dealValue != null ? Number(lead.dealValue) : null,
      }}
      ownerName={lead.ownerId ? memberName.get(lead.ownerId) ?? null : null}
      attribution={{
        campaign: camp ?? null,
        adGroup: group?.name ?? null,
        ad: ad?.name ?? null,
        form: form?.name ?? null,
        account: account?.name ?? null,
      }}
      answers={answers.map((a) => ({ id: a.id, label: a.label, value: pii ? a.value : /mail|phone|t[ée]l/i.test(a.questionKey) ? "•••" : a.value }))}
      tasks={openTasks}
      timeline={timeline}
      members={members}
      customFields={fields.map((f) => ({ key: f.key, label: f.label }))}
      currency={s.workspace.currency}
      timezone={s.workspace.timezone}
      perms={{ edit: can(s.role, "leads.edit"), assign: can(s.role, "leads.assign"), merge: can(s.role, "leads.merge") }}
    />
  );
}
