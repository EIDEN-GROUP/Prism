import { and, asc, eq, isNull, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  activities,
  leadAnswers,
  leads,
  memberships,
  notifications,
  users,
  workspaces,
  type LeadStatus,
} from "@/lib/db/schema";
import type { Locale } from "@/lib/i18n/dict";
import { normalizeEmail, normalizePhone } from "@/lib/utils";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Exec = typeof db | Tx;

export async function logActivity(
  x: Exec,
  input: { workspaceId: string; leadId: string; userId?: string | null; type: string; data?: Record<string, unknown>; at?: Date },
) {
  await x.insert(activities).values({
    workspaceId: input.workspaceId,
    leadId: input.leadId,
    userId: input.userId ?? null,
    type: input.type,
    data: input.data ?? {},
    ...(input.at ? { createdAt: input.at } : {}),
  });
}

export async function notify(
  x: Exec,
  input: { workspaceId: string; userId: string; kind: string; title: string; body?: string; href?: string; dedupeKey?: string },
) {
  await x
    .insert(notifications)
    .values({ ...input, body: input.body ?? null, href: input.href ?? null, dedupeKey: input.dedupeKey ?? null })
    .onConflictDoNothing();
}

type Text = { title: string; body?: string };

export async function notifyRoles(
  x: Exec,
  workspaceId: string,
  roles: string[],
  /** A function writes the text in each person's own language. */
  input: { kind: string; href?: string; dedupeKey?: string } & (Text | { text: (locale: Locale) => Text }),
) {
  const members = await x
    .select({ userId: memberships.userId, role: memberships.role, locale: users.locale })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.active, true)));
  for (const m of members.filter((m) => roles.includes(m.role))) {
    const { kind, href, dedupeKey } = input;
    const { title, body } = "text" in input ? input.text(m.locale === "fr" ? "fr" : "en") : input;
    await notify(x, { workspaceId, userId: m.userId, kind, href, dedupeKey, title, body });
  }
}

/** Picks the next available agent atomically. Returns null when nobody is in rotation. */
export async function nextRoundRobinOwner(x: Exec, workspaceId: string): Promise<string | null> {
  const pool = await x
    .select({ userId: memberships.userId })
    .from(memberships)
    .where(
      and(
        eq(memberships.workspaceId, workspaceId),
        eq(memberships.active, true),
        eq(memberships.available, true),
        eq(memberships.role, "AGENT"),
      ),
    )
    .orderBy(asc(memberships.createdAt), asc(memberships.userId));
  if (!pool.length) return null;
  const [w] = await x
    .update(workspaces)
    .set({ rrCursor: sql`${workspaces.rrCursor} + 1` })
    .where(eq(workspaces.id, workspaceId))
    .returning({ c: workspaces.rrCursor });
  return pool[(w!.c - 1) % pool.length]!.userId;
}

/** Canonical mapping of provider question keys to typed lead columns. Unknown keys stay as answers. */
export function mapCanonical(fields: { key: string; label: string; value: string }[]) {
  const by = (re: RegExp) => fields.find((f) => re.test(f.key.toLowerCase()) || re.test(f.label.toLowerCase()))?.value?.trim();
  const first = by(/^first[_ ]?name$|^pr[ée]nom$/);
  const last = by(/^last[_ ]?name$|^nom$/);
  const full = by(/^full[_ ]?name$|^nom complet$|^name$/) ?? [first, last].filter(Boolean).join(" ");
  return {
    fullName: full || "",
    phone: by(/phone|t[ée]l[ée]phone|mobile|whatsapp/) ?? null,
    email: by(/e-?mail/) ?? null,
    city: by(/^city$|ville/) ?? null,
    // Exact names first; "Niveau de formation" is about education, not the course wanted.
    productInterest:
      by(/^(int[ée]r[eê]t|interest|product|produit|formation|offre)$/) ??
      by(/^(?!.*(niveau|level)).*(int[ée]r[eê]t|interest|product|produit|formation|offre)/) ??
      null,
  };
}

export type IngestInput = {
  workspaceId: string;
  source: "META_ADS" | "GOOGLE_ADS" | "MANUAL" | "IMPORT";
  externalLeadId?: string | null;
  submittedAt?: Date;
  adAccountId?: string | null;
  campaignId?: string | null;
  adGroupId?: string | null;
  adId?: string | null;
  formId?: string | null;
  fields?: { key: string; label: string; value: string }[];
  fullName?: string;
  phone?: string | null;
  email?: string | null;
  city?: string | null;
  productInterest?: string | null;
  ownerId?: string | null;
  createdByUserId?: string | null;
  raw?: unknown;
  autoAssign?: boolean;
};

/**
 * Idempotent lead intake. Provider lead ID is the strongest key; a second delivery of the same
 * submission (webhook + scheduled poll, reconnect, retry) returns the existing record. Matching
 * phone/email from a *different* submission creates a new record tagged as a possible duplicate,
 * so source submissions are never silently discarded.
 */
export async function ingestLead(input: IngestInput): Promise<{ id: string; created: boolean; duplicateOf?: string }> {
  const canonical = input.fields ? mapCanonical(input.fields) : null;
  const fullName = (input.fullName ?? canonical?.fullName ?? "").trim();
  const phone = input.phone ?? canonical?.phone ?? null;
  const email = input.email ?? canonical?.email ?? null;
  const phoneN = normalizePhone(phone);
  const emailN = normalizeEmail(email);

  return db.transaction(async (tx) => {
    if (input.externalLeadId) {
      const [existing] = await tx
        .select({ id: leads.id, adAccountId: leads.adAccountId, campaignId: leads.campaignId, adGroupId: leads.adGroupId, adId: leads.adId, formId: leads.formId, confirmed: sql<boolean>`${leads.rawPayload} is not null` })
        .from(leads)
        .where(
          and(
            eq(leads.workspaceId, input.workspaceId),
            eq(leads.source, input.source),
            eq(leads.externalLeadId, input.externalLeadId),
          ),
        )
        .limit(1);
      if (existing) {
        // A lead that came from a file first: the platform, or a newer file, can fill in which ad it belongs to.
        const links = {
          adAccountId: existing.adAccountId ?? input.adAccountId ?? null,
          campaignId: existing.campaignId ?? input.campaignId ?? null,
          adGroupId: existing.adGroupId ?? input.adGroupId ?? null,
          adId: existing.adId ?? input.adId ?? null,
          formId: existing.formId ?? input.formId ?? null,
        };
        const confirms = !existing.confirmed && input.raw != null;
        if (confirms || (Object.keys(links) as (keyof typeof links)[]).some((k) => links[k] !== existing[k])) {
          await tx.update(leads).set({ ...links, ...(confirms ? { rawPayload: input.raw as object } : {}) }).where(eq(leads.id, existing.id));
        }
        return { id: existing.id, created: false };
      }
    }

    let duplicateOf: string | undefined;
    if (phoneN || emailN) {
      const conds = [phoneN ? eq(leads.phoneNormalized, phoneN) : undefined, emailN ? eq(leads.emailNormalized, emailN) : undefined].filter(
        Boolean,
      ) as ReturnType<typeof eq>[];
      const [dup] = await tx
        .select({ id: leads.id })
        .from(leads)
        .where(and(eq(leads.workspaceId, input.workspaceId), isNull(leads.mergedIntoId), or(...conds)))
        .limit(1);
      duplicateOf = dup?.id;
    }

    const [ws] = await tx.select().from(workspaces).where(eq(workspaces.id, input.workspaceId));
    let ownerId = input.ownerId ?? null;
    if (!ownerId && input.autoAssign !== false && ws?.settings.autoAssign === "ROUND_ROBIN") {
      ownerId = await nextRoundRobinOwner(tx, input.workspaceId);
    }

    const inserted = await tx
      .insert(leads)
      .values({
        workspaceId: input.workspaceId,
        source: input.source,
        externalLeadId: input.externalLeadId ?? null,
        submittedAt: input.submittedAt ?? new Date(),
        adAccountId: input.adAccountId ?? null,
        campaignId: input.campaignId ?? null,
        adGroupId: input.adGroupId ?? null,
        adId: input.adId ?? null,
        formId: input.formId ?? null,
        fullName,
        phone,
        email,
        phoneNormalized: phoneN,
        emailNormalized: emailN,
        city: input.city ?? canonical?.city ?? null,
        productInterest: input.productInterest ?? canonical?.productInterest ?? null,
        ownerId,
        status: "NEW",
        outcome: "NOT_CONTACTED",
        tags: duplicateOf ? ["possible-duplicate"] : [],
        rawPayload: (input.raw as object) ?? null,
        lastActivityAt: input.submittedAt ?? new Date(),
      })
      // Race-safe: concurrent webhook + poll on the same external id.
      .onConflictDoNothing()
      .returning({ id: leads.id });

    if (!inserted[0]) {
      const [again] = await tx
        .select({ id: leads.id })
        .from(leads)
        .where(
          and(
            eq(leads.workspaceId, input.workspaceId),
            eq(leads.source, input.source),
            eq(leads.externalLeadId, input.externalLeadId!),
          ),
        );
      return { id: again!.id, created: false };
    }
    const id = inserted[0].id;

    if (input.fields?.length) {
      await tx.insert(leadAnswers).values(
        input.fields.map((f) => ({
          leadId: id,
          questionKey: f.key,
          label: f.label,
          value: f.value,
          sourceLeadExternalId: input.externalLeadId ?? null,
        })),
      );
    }
    await logActivity(tx, {
      workspaceId: input.workspaceId,
      leadId: id,
      userId: input.createdByUserId ?? null,
      type: "created",
      data: { source: input.source, duplicateOf: duplicateOf ?? null },
      at: input.submittedAt,
    });
    if (ownerId) {
      await logActivity(tx, { workspaceId: input.workspaceId, leadId: id, type: "assigned", data: { to: ownerId, auto: true }, at: input.submittedAt });
      // The first import brings months of old leads; only recent ones deserve an alert.
      const recent = !input.submittedAt || Date.now() - input.submittedAt.getTime() < 2 * 86400_000;
      if (recent && ownerId !== input.createdByUserId) {
        await notify(tx, {
          workspaceId: input.workspaceId,
          userId: ownerId,
          kind: "lead.assigned",
          title: fullName || "New lead",
          body: canonical?.productInterest ?? input.productInterest ?? undefined,
          href: `/leads/${id}`,
          dedupeKey: `assigned:${id}`,
        });
      }
    }
    return { id, created: true, duplicateOf };
  });
}

/** Status transitions also maintain the timestamps the funnel and SLA reports rely on. */
export function statusSideEffects(
  status: LeadStatus,
  current: { firstContactedAt: Date | null; convertedAt: Date | null; qualifiedAt: Date | null; appointmentAt: Date | null },
) {
  const now = new Date();
  const patch: Partial<typeof leads.$inferInsert> = { status, lastActivityAt: now };
  if (status !== "NEW" && !current.firstContactedAt) patch.firstContactedAt = now;
  // Funnel stages record the first time a lead *reached* them, so later losses don't erase history.
  if (["QUALIFIED", "APPOINTMENT", "WON"].includes(status) && !current.qualifiedAt) patch.qualifiedAt = now;
  if (["APPOINTMENT", "WON"].includes(status) && !current.appointmentAt) patch.appointmentAt = now;
  if (status === "WON" && !current.convertedAt) patch.convertedAt = now;
  if (status !== "WON") patch.convertedAt = null;
  return patch;
}
