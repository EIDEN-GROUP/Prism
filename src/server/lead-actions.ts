"use server";
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  activities,
  calls,
  leadAnswers,
  leads,
  memberships,
  notes,
  savedViews,
  tasks,
  type LeadStatus,
} from "@/lib/db/schema";
import { authorize, type SessionContext } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { audit } from "@/lib/audit";
import { ingestLead, logActivity, notify, statusSideEffects } from "@/lib/leads/core";
import { normalizeEmail, normalizePhone } from "@/lib/utils";
import { run, UserError } from "./action";

const id = z.string().uuid();
const statusZ = z.enum(["NEW", "CONTACTING", "QUALIFIED", "APPOINTMENT", "WON", "DISQUALIFIED", "LOST"]);
const outcomeZ = z.enum(["NOT_CONTACTED", "ANSWERED", "NO_ANSWER", "BUSY", "INVALID_NUMBER", "INTERESTED", "CALLBACK", "NOT_INTERESTED", "DUPLICATE", "UNQUALIFIED", "CUSTOMER", "ARCHIVED"]);

/** Loads a lead the current user may modify (tenant + ownership scoped). */
async function writable(s: SessionContext, leadId: string) {
  const [l] = await db
    .select()
    .from(leads)
    .where(and(eq(leads.id, leadId), eq(leads.workspaceId, s.workspace.id), isNull(leads.mergedIntoId)));
  if (!l) throw new UserError("Lead not found.");
  if (!can(s.role, "leads.edit")) throw new UserError("Your role doesn't allow editing leads.");
  if (!can(s.role, "leads.viewAll") && l.ownerId !== s.user.id) throw new UserError("You can only edit your own leads.");
  return l;
}

async function assertMember(s: SessionContext, userId: string) {
  const [m] = await db
    .select()
    .from(memberships)
    .where(and(eq(memberships.workspaceId, s.workspace.id), eq(memberships.userId, userId), eq(memberships.active, true)));
  if (!m) throw new UserError("That person isn't an active member of this workspace.");
}

/** Keeps leads.next_follow_up_at equal to the earliest open task. */
async function refreshNextFollowUp(leadId: string) {
  await db.execute(sql`
    update leads set next_follow_up_at = (
      select min(due_at) from tasks where tasks.lead_id = ${leadId} and tasks.done = false
    ) where id = ${leadId}`);
}

const done = (leadId?: string) => {
  revalidatePath("/leads");
  if (leadId) revalidatePath(`/leads/${leadId}`);
  revalidatePath("/overview");
  revalidatePath("/activities");
};

/* --------------------------------------------------------------- create */

const createZ = z.object({
  fullName: z.string().trim().min(2, "Enter the lead's name.").max(120),
  phone: z.string().trim().max(40).optional().default(""),
  email: z.string().trim().max(160).optional().default(""),
  city: z.string().trim().max(80).optional().default(""),
  productInterest: z.string().trim().max(160).optional().default(""),
  ownerId: z.string().optional().default(""),
  note: z.string().trim().max(4000).optional().default(""),
});

export async function createLead(input: z.input<typeof createZ>) {
  return run(async () => {
    const s = await authorize("leads.create");
    const d = createZ.parse(input);
    if (!d.phone && !d.email) throw new UserError("Add a phone number or an email.");
    if (d.email && !normalizeEmail(d.email)) throw new UserError("That email address doesn't look right.");
    const phoneN = normalizePhone(d.phone);
    const emailN = normalizeEmail(d.email);
    const [dup] = await db
      .select({ id: leads.id, ownerId: leads.ownerId })
      .from(leads)
      .where(
        and(
          eq(leads.workspaceId, s.workspace.id),
          isNull(leads.mergedIntoId),
          or(phoneN ? eq(leads.phoneNormalized, phoneN) : undefined, emailN ? eq(leads.emailNormalized, emailN) : undefined),
        ),
      )
      .limit(1);
    if (dup && !can(s.role, "leads.viewAll") && dup.ownerId !== s.user.id)
      throw new UserError("This contact is already in the CRM and isn't assigned to you. Ask your manager.");
    if (dup) return { id: dup.id, duplicate: true };
    let ownerId: string | null = null;
    if (d.ownerId && can(s.role, "leads.assign")) {
      await assertMember(s, d.ownerId);
      ownerId = d.ownerId;
    } else if (s.role === "AGENT") ownerId = s.user.id;
    const res = await ingestLead({
      workspaceId: s.workspace.id,
      source: "MANUAL",
      fullName: d.fullName,
      phone: d.phone || null,
      email: d.email || null,
      city: d.city || null,
      productInterest: d.productInterest || null,
      ownerId,
      createdByUserId: s.user.id,
      autoAssign: !ownerId,
    });
    if (d.note) await db.insert(notes).values({ workspaceId: s.workspace.id, leadId: res.id, userId: s.user.id, body: d.note });
    await audit({ workspaceId: s.workspace.id, userId: s.user.id }, "lead.create", { type: "lead", id: res.id });
    done(res.id);
    return { id: res.id, duplicate: false };
  });
}

/* ----------------------------------------------------------------- bulk */

export async function bulkAssign(ids: string[], ownerId: string | null) {
  return run(async () => {
    const s = await authorize("leads.assign");
    const list = z.array(id).min(1).max(500).parse(ids);
    if (ownerId) await assertMember(s, id.parse(ownerId));
    const updated = await db
      .update(leads)
      .set({ ownerId, lastActivityAt: new Date() })
      .where(and(eq(leads.workspaceId, s.workspace.id), inArray(leads.id, list), isNull(leads.mergedIntoId)))
      .returning({ id: leads.id });
    if (updated.length) {
      await db.insert(activities).values(
        updated.map((u) => ({ workspaceId: s.workspace.id, leadId: u.id, userId: s.user.id, type: "assigned", data: { to: ownerId } })),
      );
      if (ownerId && ownerId !== s.user.id)
        await notify(db, {
          workspaceId: s.workspace.id,
          userId: ownerId,
          kind: "lead.assigned",
          title: updated.length === 1 ? "A lead was assigned to you" : `${updated.length} leads were assigned to you`,
          href: updated.length === 1 ? `/leads/${updated[0]!.id}` : "/leads?view=mine",
        });
    }
    await audit({ workspaceId: s.workspace.id, userId: s.user.id }, "lead.bulk_assign", { type: "lead" }, { count: updated.length, ownerId });
    done();
    return { count: updated.length };
  });
}

export async function bulkStatus(ids: string[], status: LeadStatus) {
  return run(async () => {
    const s = await authorize("leads.edit");
    const list = z.array(id).min(1).max(500).parse(ids);
    const st = statusZ.parse(status);
    const rows = await db
      .select()
      .from(leads)
      .where(
        and(
          eq(leads.workspaceId, s.workspace.id),
          inArray(leads.id, list),
          isNull(leads.mergedIntoId),
          can(s.role, "leads.viewAll") ? undefined : eq(leads.ownerId, s.user.id),
        ),
      );
    for (const l of rows) {
      await db.update(leads).set(statusSideEffects(st, l)).where(eq(leads.id, l.id));
    }
    if (rows.length)
      await db.insert(activities).values(rows.map((l) => ({ workspaceId: s.workspace.id, leadId: l.id, userId: s.user.id, type: "status", data: { from: l.status, to: st } })));
    await audit({ workspaceId: s.workspace.id, userId: s.user.id }, "lead.bulk_status", { type: "lead" }, { count: rows.length, status: st });
    done();
    return { count: rows.length };
  });
}

/* --------------------------------------------------------------- update */

const updateZ = z.object({
  status: statusZ.optional(),
  outcome: outcomeZ.nullable().optional(),
  priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]).optional(),
  ownerId: z.string().uuid().nullable().optional(),
  fullName: z.string().trim().min(1).max(120).optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  email: z.string().trim().max(160).nullable().optional(),
  city: z.string().trim().max(80).nullable().optional(),
  productInterest: z.string().trim().max(160).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  customFields: z.record(z.string(), z.string().max(500)).optional(),
});

export async function updateLead(leadId: string, patch: z.input<typeof updateZ>) {
  return run(async () => {
    const s = await authorize();
    const l = await writable(s, id.parse(leadId));
    const d = updateZ.parse(patch);
    const set: Partial<typeof leads.$inferInsert> = {};
    const events: { type: string; data: Record<string, unknown> }[] = [];
    if (d.status && d.status !== l.status) {
      Object.assign(set, statusSideEffects(d.status, l));
      events.push({ type: "status", data: { from: l.status, to: d.status } });
    }
    if (d.outcome !== undefined && d.outcome !== l.outcome) set.outcome = d.outcome;
    if (d.priority && d.priority !== l.priority) {
      set.priority = d.priority;
      events.push({ type: "priority", data: { to: d.priority } });
    }
    if (d.ownerId !== undefined && d.ownerId !== l.ownerId) {
      if (!can(s.role, "leads.assign")) throw new UserError("Your role doesn't allow reassigning leads.");
      if (d.ownerId) await assertMember(s, d.ownerId);
      set.ownerId = d.ownerId;
      events.push({ type: "assigned", data: { to: d.ownerId } });
      if (d.ownerId && d.ownerId !== s.user.id)
        await notify(db, { workspaceId: s.workspace.id, userId: d.ownerId, kind: "lead.assigned", title: l.fullName || "Lead assigned", href: `/leads/${l.id}`, dedupeKey: `assigned:${l.id}:${Date.now()}` });
    }
    const detailKeys = ["fullName", "phone", "email", "city", "productInterest"] as const;
    const changed: string[] = [];
    for (const k of detailKeys) {
      if (d[k] !== undefined && d[k] !== l[k]) {
        (set as Record<string, unknown>)[k] = d[k] || (k === "fullName" ? l.fullName : null);
        changed.push(k);
      }
    }
    if (d.email !== undefined) {
      if (d.email && !normalizeEmail(d.email)) throw new UserError("That email address doesn't look right.");
      set.emailNormalized = normalizeEmail(d.email);
    }
    if (d.phone !== undefined) set.phoneNormalized = normalizePhone(d.phone);
    if (d.tags) set.tags = [...new Set(d.tags)];
    if (d.customFields) set.customFields = { ...l.customFields, ...d.customFields };
    if (changed.length) events.push({ type: "updated", data: { fields: changed } });
    if (Object.keys(set).length === 0) return { changed: false };
    set.lastActivityAt = new Date();
    await db.update(leads).set(set).where(eq(leads.id, l.id));
    if (events.length) await db.insert(activities).values(events.map((e) => ({ workspaceId: s.workspace.id, leadId: l.id, userId: s.user.id, ...e })));
    await audit({ workspaceId: s.workspace.id, userId: s.user.id }, "lead.update", { type: "lead", id: l.id }, { fields: Object.keys(set) });
    done(l.id);
    return { changed: true };
  });
}

/* ------------------------------------------------------------- activity */

const callZ = z.object({
  outcome: z.enum(["ANSWERED", "NO_ANSWER", "BUSY", "INVALID_NUMBER", "VOICEMAIL", "CALLBACK_REQUESTED"]),
  durationMin: z.coerce.number().min(0).max(600).optional(),
  notes: z.string().trim().max(4000).optional().default(""),
  followUpAt: z.string().optional().default(""),
});

const OUTCOME_FROM_CALL: Record<string, string> = {
  NO_ANSWER: "NO_ANSWER",
  BUSY: "BUSY",
  VOICEMAIL: "NO_ANSWER",
  INVALID_NUMBER: "INVALID_NUMBER",
  CALLBACK_REQUESTED: "CALLBACK",
  ANSWERED: "ANSWERED",
};
/** An answered call replaces these, but not a judgement such as "Not interested" or "Customer". */
const UNREACHED = [null, "NOT_CONTACTED", "NO_ANSWER", "BUSY", "INVALID_NUMBER", "CALLBACK"];

export async function logCall(leadId: string, input: z.input<typeof callZ>) {
  return run(async () => {
    const s = await authorize();
    const l = await writable(s, id.parse(leadId));
    const d = callZ.parse(input);
    const now = new Date();
    await db.transaction(async (tx) => {
      await tx.insert(calls).values({
        workspaceId: s.workspace.id,
        leadId: l.id,
        userId: s.user.id,
        startedAt: now,
        durationSec: d.durationMin != null ? Math.round(d.durationMin * 60) : null,
        outcome: d.outcome,
        notes: d.notes || null,
      });
      const patch: Partial<typeof leads.$inferInsert> = { lastActivityAt: now };
      if (d.outcome !== "ANSWERED" || UNREACHED.includes(l.outcome)) patch.outcome = OUTCOME_FROM_CALL[d.outcome];
      if (l.status === "NEW") Object.assign(patch, statusSideEffects("CONTACTING", l));
      if (!l.firstContactedAt) patch.firstContactedAt = now;
      // Only early leads: a dead number must not undo a won or qualified lead.
      if (d.outcome === "INVALID_NUMBER" && ["NEW", "CONTACTING"].includes(l.status)) Object.assign(patch, statusSideEffects("DISQUALIFIED", l));
      await tx.update(leads).set(patch).where(eq(leads.id, l.id));
      await logActivity(tx, { workspaceId: s.workspace.id, leadId: l.id, userId: s.user.id, type: "call", data: { outcome: d.outcome, notes: d.notes || null } });
      if (d.followUpAt) {
        const due = new Date(d.followUpAt);
        if (Number.isNaN(due.getTime())) throw new UserError("Pick a valid follow-up time.");
        await tx.insert(tasks).values({
          workspaceId: s.workspace.id,
          leadId: l.id,
          assigneeId: l.ownerId ?? s.user.id,
          createdById: s.user.id,
          kind: "CALLBACK",
          title: d.outcome === "CALLBACK_REQUESTED" ? "Callback requested" : "Call again",
          dueAt: due,
        });
        await logActivity(tx, { workspaceId: s.workspace.id, leadId: l.id, userId: s.user.id, type: "task", data: { title: "Callback", dueAt: due.toISOString() } });
      }
    });
    await refreshNextFollowUp(l.id);
    done(l.id);
  });
}

export async function addNote(leadId: string, body: string) {
  return run(async () => {
    const s = await authorize();
    const l = await writable(s, id.parse(leadId));
    const text = z.string().trim().min(1, "Write something first.").max(4000).parse(body);
    await db.insert(notes).values({ workspaceId: s.workspace.id, leadId: l.id, userId: s.user.id, body: text });
    await db.update(leads).set({ lastActivityAt: new Date() }).where(eq(leads.id, l.id));
    done(l.id);
  });
}

const taskZ = z.object({
  title: z.string().trim().min(2, "Describe the follow-up.").max(200),
  dueAt: z.string().min(1, "Pick a due date."),
  kind: z.enum(["CALLBACK", "FOLLOW_UP", "TODO"]).default("FOLLOW_UP"),
  assigneeId: z.string().uuid().optional(),
});

export async function scheduleFollowUp(leadId: string, input: z.input<typeof taskZ>) {
  return run(async () => {
    const s = await authorize();
    const l = await writable(s, id.parse(leadId));
    const d = taskZ.parse(input);
    const due = new Date(d.dueAt);
    if (Number.isNaN(due.getTime())) throw new UserError("Pick a valid due date.");
    let assignee = l.ownerId ?? s.user.id;
    if (d.assigneeId && d.assigneeId !== assignee) {
      if (!can(s.role, "leads.assign")) throw new UserError("Your role doesn't allow assigning tasks to others.");
      await assertMember(s, d.assigneeId);
      assignee = d.assigneeId;
    }
    await db.insert(tasks).values({ workspaceId: s.workspace.id, leadId: l.id, assigneeId: assignee, createdById: s.user.id, kind: d.kind, title: d.title, dueAt: due });
    await logActivity(db, { workspaceId: s.workspace.id, leadId: l.id, userId: s.user.id, type: "task", data: { title: d.title, dueAt: due.toISOString() } });
    if (assignee !== s.user.id)
      await notify(db, { workspaceId: s.workspace.id, userId: assignee, kind: "task.assigned", title: d.title, body: l.fullName, href: `/leads/${l.id}` });
    await refreshNextFollowUp(l.id);
    done(l.id);
  });
}

export async function completeTask(taskId: string) {
  return run(async () => {
    const s = await authorize();
    const [t] = await db.select().from(tasks).where(and(eq(tasks.id, id.parse(taskId)), eq(tasks.workspaceId, s.workspace.id)));
    if (!t) throw new UserError("Task not found.");
    if (!can(s.role, "leads.viewAll") && t.assigneeId !== s.user.id) throw new UserError("You can only complete your own tasks.");
    if (!can(s.role, "leads.edit")) throw new UserError("Your role doesn't allow this action.");
    await db.update(tasks).set({ done: !t.done, doneAt: t.done ? null : new Date() }).where(eq(tasks.id, t.id));
    if (t.leadId) {
      if (!t.done) await logActivity(db, { workspaceId: s.workspace.id, leadId: t.leadId, userId: s.user.id, type: "taskDone", data: { title: t.title } });
      await refreshNextFollowUp(t.leadId);
    }
    done(t.leadId ?? undefined);
    return { done: !t.done };
  });
}

export async function markWon(leadId: string, value: number) {
  return run(async () => {
    const s = await authorize();
    const l = await writable(s, id.parse(leadId));
    const v = z.coerce.number().min(0).max(100_000_000).parse(value);
    await db.update(leads).set({ ...statusSideEffects("WON", l), outcome: "CUSTOMER", dealValue: v.toFixed(2) }).where(eq(leads.id, l.id));
    await db.update(tasks).set({ done: true, doneAt: new Date() }).where(and(eq(tasks.leadId, l.id), eq(tasks.done, false)));
    await refreshNextFollowUp(l.id);
    await logActivity(db, { workspaceId: s.workspace.id, leadId: l.id, userId: s.user.id, type: "won", data: { value: v } });
    await audit({ workspaceId: s.workspace.id, userId: s.user.id }, "lead.won", { type: "lead", id: l.id }, { value: v });
    done(l.id);
  });
}

export async function markLost(leadId: string, reason: string, status: "LOST" | "DISQUALIFIED" = "LOST") {
  return run(async () => {
    const s = await authorize();
    const l = await writable(s, id.parse(leadId));
    const r = z.string().trim().max(300).parse(reason);
    await db
      .update(leads)
      .set({ ...statusSideEffects(status, l), lostReason: r || null, outcome: status === "LOST" ? "ARCHIVED" : "UNQUALIFIED" })
      .where(eq(leads.id, l.id));
    await logActivity(db, { workspaceId: s.workspace.id, leadId: l.id, userId: s.user.id, type: "status", data: { from: l.status, to: status, reason: r } });
    done(l.id);
  });
}

const earliest = (a: Date | null, b: Date | null) => (a && b ? (a < b ? a : b) : a ?? b);

/** Merge `sourceId` into `targetId`. Nothing is deleted: the source record stays, flagged as merged. */
export async function mergeLeads(sourceId: string, targetId: string) {
  return run(async () => {
    const s = await authorize("leads.merge");
    const [src, dst] = await Promise.all([writable(s, id.parse(sourceId)), writable(s, id.parse(targetId))]);
    if (src.id === dst.id) throw new UserError("Pick a different lead to keep.");
    await db.transaction(async (tx) => {
      await tx.update(calls).set({ leadId: dst.id }).where(eq(calls.leadId, src.id));
      await tx.update(notes).set({ leadId: dst.id }).where(eq(notes.leadId, src.id));
      await tx.update(tasks).set({ leadId: dst.id }).where(eq(tasks.leadId, src.id));
      await tx.update(activities).set({ leadId: dst.id }).where(eq(activities.leadId, src.id));
      const answers = await tx.select().from(leadAnswers).where(eq(leadAnswers.leadId, src.id));
      if (answers.length)
        await tx.insert(leadAnswers).values(
          answers.map((a) => ({ leadId: dst.id, questionKey: a.questionKey, label: a.label, value: a.value, sourceLeadExternalId: a.sourceLeadExternalId ?? src.externalLeadId })),
        );
      await tx
        .update(leads)
        .set({
          phone: dst.phone ?? src.phone,
          email: dst.email ?? src.email,
          phoneNormalized: dst.phoneNormalized ?? src.phoneNormalized,
          emailNormalized: dst.emailNormalized ?? src.emailNormalized,
          city: dst.city ?? src.city,
          productInterest: dst.productInterest ?? src.productInterest,
          tags: [...new Set([...dst.tags, ...src.tags].filter((t) => t !== "possible-duplicate"))],
          firstContactedAt: earliest(dst.firstContactedAt, src.firstContactedAt),
          qualifiedAt: earliest(dst.qualifiedAt, src.qualifiedAt),
          appointmentAt: earliest(dst.appointmentAt, src.appointmentAt),
          // A sale on the hidden record moves to the kept one; merged records are left out of reports.
          ...(src.status === "WON" && dst.status !== "WON"
            ? { status: src.status, outcome: src.outcome, dealValue: src.dealValue, convertedAt: src.convertedAt, lostReason: null }
            : {}),
          lastActivityAt: new Date(),
        })
        .where(eq(leads.id, dst.id));
      await tx.update(leads).set({ mergedIntoId: dst.id, outcome: "DUPLICATE" }).where(eq(leads.id, src.id));
      await logActivity(tx, { workspaceId: s.workspace.id, leadId: dst.id, userId: s.user.id, type: "merged", data: { from: src.id, fromName: src.fullName, fromExternalId: src.externalLeadId, fromSource: src.source } });
    });
    await refreshNextFollowUp(dst.id);
    await audit({ workspaceId: s.workspace.id, userId: s.user.id }, "lead.merge", { type: "lead", id: dst.id }, { from: src.id });
    done(dst.id);
    return { id: dst.id };
  });
}

/* ----------------------------------------------------------- saved views */

export async function saveView(name: string, query: string) {
  return run(async () => {
    const s = await authorize();
    const n = z.string().trim().min(1, "Name the view.").max(60).parse(name);
    const q = z.string().max(1000).parse(query).replace(/(^|&)page=\d+/g, "");
    const [v] = await db.insert(savedViews).values({ workspaceId: s.workspace.id, userId: s.user.id, name: n, query: q }).returning();
    revalidatePath("/leads");
    return { id: v!.id };
  });
}

export async function deleteView(viewId: string) {
  return run(async () => {
    const s = await authorize();
    await db.delete(savedViews).where(and(eq(savedViews.id, id.parse(viewId)), eq(savedViews.workspaceId, s.workspace.id), eq(savedViews.userId, s.user.id)));
    revalidatePath("/leads");
  });
}

/** Search used by the merge picker. */
export async function searchLeadsForMerge(q: string, excludeId: string) {
  return run(async () => {
    const s = await authorize("leads.merge");
    const term = `%${z.string().trim().min(1).max(80).parse(q).replace(/[%_\\]/g, "")}%`;
    return db
      .select({ id: leads.id, fullName: leads.fullName, phone: leads.phone, email: leads.email, submittedAt: leads.submittedAt })
      .from(leads)
      .where(
        and(
          eq(leads.workspaceId, s.workspace.id),
          isNull(leads.mergedIntoId),
          sql`${leads.id} <> ${id.parse(excludeId)}`,
          or(sql`${leads.fullName} ilike ${term}`, sql`${leads.phone} ilike ${term}`, sql`${leads.email} ilike ${term}`),
        ),
      )
      .orderBy(asc(leads.fullName))
      .limit(8);
  });
}
