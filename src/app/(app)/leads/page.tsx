import { and, count, desc, eq, isNull, or } from "drizzle-orm";
import { db } from "@/lib/db";
import { campaigns, leads, savedViews, users } from "@/lib/db/schema";
import { requireSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { getT } from "@/lib/i18n/server";
import { fmtNum } from "@/lib/format";
import { maskEmail, maskPhone } from "@/lib/utils";
import { PageHeader } from "@/components/ui/panel";
import { LeadsTable } from "@/components/app/leads-table";
import { ImportLeadsButton } from "@/components/app/import-leads";
import { NewLeadButton } from "@/components/app/new-lead";
import { verified } from "@/lib/leads/verified";
import { buildLeadWhere, leadOrder, type LeadParams } from "@/server/lead-filters";
import { listMembers } from "@/server/members";

export const metadata = { title: "Leads" };
const PAGE = 50;

export default async function LeadsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await requireSession();
  const t = await getT();
  const sp = (await searchParams) as LeadParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const where = buildLeadWhere(s, sp);

  const [rows, [total], members, camps, views] = await Promise.all([
    db
      .select({
        id: leads.id,
        fullName: leads.fullName,
        phone: leads.phone,
        email: leads.email,
        city: leads.city,
        productInterest: leads.productInterest,
        source: leads.source,
        status: leads.status,
        outcome: leads.outcome,
        priority: leads.priority,
        submittedAt: leads.submittedAt,
        nextFollowUpAt: leads.nextFollowUpAt,
        tags: leads.tags,
        ownerId: leads.ownerId,
        ownerName: users.name,
        campaignName: campaigns.name,
        verified,
      })
      .from(leads)
      .leftJoin(users, eq(users.id, leads.ownerId))
      .leftJoin(campaigns, eq(campaigns.id, leads.campaignId))
      .where(where)
      .orderBy(leadOrder(sp.sort))
      .limit(PAGE)
      .offset((page - 1) * PAGE),
    db.select({ n: count() }).from(leads).where(where),
    listMembers(s.workspace.id),
    db.select({ id: campaigns.id, name: campaigns.name }).from(campaigns).where(eq(campaigns.workspaceId, s.workspace.id)).orderBy(campaigns.name),
    db
      .select()
      .from(savedViews)
      .where(and(eq(savedViews.workspaceId, s.workspace.id), or(eq(savedViews.userId, s.user.id), isNull(savedViews.userId))))
      .orderBy(desc(savedViews.createdAt)),
  ]);

  const pii = can(s.role, "leads.viewPII");
  const data = rows.map((r) => ({ ...r, phone: pii ? r.phone : maskPhone(r.phone), email: pii ? r.email : maskEmail(r.email) }));

  return (
    <>
      <PageHeader
        title={t("leads.title")}
        sub={`${fmtNum(total?.n ?? 0, t.locale)} ${t("common.results")}`}
        actions={
          <>
            {can(s.role, "leads.assign") && <ImportLeadsButton defaultOpen={(sp as { import?: string }).import === "1"} />}
            {can(s.role, "leads.create") && <NewLeadButton members={can(s.role, "leads.assign") ? members : []} />}
          </>
        }
      />
      <LeadsTable
        rows={data}
        total={total?.n ?? 0}
        page={page}
        pageSize={PAGE}
        members={members}
        campaigns={camps}
        views={views.map((v) => ({ id: v.id, name: v.name, query: v.query }))}
        perms={{ assign: can(s.role, "leads.assign"), edit: can(s.role, "leads.edit"), export: can(s.role, "leads.export"), viewAll: can(s.role, "leads.viewAll") }}
      />
    </>
  );
}
