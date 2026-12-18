"use client";
import { RelTime } from "@/components/ui/rel-time";
import { AnimatePresence, motion } from "framer-motion";
import { BookmarkPlus, ChevronLeft, ChevronRight, Download, Inbox, Phone, Search, SlidersHorizontal, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/field";
import { Avatar, Checkbox } from "@/components/ui/misc";
import { EmptyState, Panel } from "@/components/ui/panel";
import { fmtDateTime } from "@/lib/format";
import { useT } from "@/lib/i18n/client";
import type { DictKey } from "@/lib/i18n/dict";
import { cn } from "@/lib/utils";
import { bulkAssign, bulkStatus, deleteView, saveView } from "@/server/lead-actions";
import { useParamSetter } from "./filters";
import { priorityTone, ProviderTag, StatusBadge, UnverifiedBadge } from "./status";

type Row = {
  id: string;
  fullName: string;
  phone: string | null;
  email: string | null;
  city: string | null;
  productInterest: string | null;
  source: string;
  status: string;
  outcome: string | null;
  priority: string;
  submittedAt: Date;
  nextFollowUpAt: Date | null;
  tags: string[];
  ownerId: string | null;
  ownerName: string | null;
  campaignName: string | null;
  verified: boolean;
};
type Member = { id: string; name: string; role: string };

const SYSTEM_VIEWS: { key: string; label: DictKey }[] = [
  { key: "all", label: "leads.view.all" },
  { key: "mine", label: "leads.view.mine" },
  { key: "new", label: "leads.view.new" },
  { key: "notContacted", label: "leads.view.notContacted" },
  { key: "noAnswer", label: "leads.view.noAnswer" },
  { key: "interested", label: "leads.view.interested" },
  { key: "callbacks", label: "leads.view.callbacks" },
  { key: "overdue", label: "leads.view.overdue" },
  { key: "converted", label: "leads.view.converted" },
  { key: "lost", label: "leads.view.lost" },
];
const STATUSES = ["NEW", "CONTACTING", "QUALIFIED", "APPOINTMENT", "WON", "DISQUALIFIED", "LOST"];

export function LeadsTable({
  rows,
  total,
  page,
  pageSize,
  members,
  campaigns,
  views,
  perms,
}: {
  rows: Row[];
  total: number;
  page: number;
  pageSize: number;
  members: Member[];
  campaigns: { id: string; name: string }[];
  views: { id: string; name: string; query: string }[];
  perms: { assign: boolean; edit: boolean; export: boolean; viewAll: boolean };
}) {
  const t = useT();
  const router = useRouter();
  const { set, sp, pending } = useParamSetter();
  const [q, setQ] = useState(sp.get("q") ?? "");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, start] = useTransition();
  const [saveOpen, setSaveOpen] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [viewName, setViewName] = useState("");
  const activeView = sp.get("view") ?? "all";
  const currentQuery = sp.toString();
  const activeSaved = views.find((v) => v.query === currentQuery.replace(/(^|&)page=\d+/g, ""));

  // Sync the search box when the URL changes elsewhere (render-time adjustment, no effect).
  const spQ = sp.get("q") ?? "";
  const [lastSpQ, setLastSpQ] = useState(spQ);
  if (spQ !== lastSpQ) {
    setLastSpQ(spQ);
    setQ(spQ);
  }
  useEffect(() => {
    const h = setTimeout(() => {
      if ((sp.get("q") ?? "") !== q) set({ q: q || null });
    }, 350);
    return () => clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);
  const [lastRows, setLastRows] = useState(rows);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [lastView, setLastView] = useState(currentQuery);
  if (rows !== lastRows) {
    // The list refreshes by itself: keep what is ticked, and point out leads that just arrived.
    const before = new Set(lastRows.map((r) => r.id));
    const here = new Set(rows.map((r) => r.id));
    setFresh(lastView === currentQuery ? new Set(rows.filter((r) => !before.has(r.id)).map((r) => r.id)) : new Set());
    setSelected((s) => new Set([...s].filter((id) => here.has(id))));
    setLastRows(rows);
    setLastView(currentQuery);
  }

  const allChecked = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const someChecked = rows.some((r) => selected.has(r.id));
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const filterCount = ["status", "source", "owner", "campaign", "priority"].filter((k) => sp.get(k)).length;
  const filtersActive = filterCount > 0 || !!sp.get("q");

  const toggle = (id: string, v: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      if (v) n.add(id);
      else n.delete(id);
      return n;
    });

  const doBulk = (fn: () => Promise<{ ok: boolean; error?: string; data?: { count: number } }>, msg: (n: number) => string) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) toast.error(r.error);
      else {
        toast.success(msg(r.data?.count ?? 0));
        setSelected(new Set());
        router.refresh();
      }
    });

  const exportHref = useMemo(() => `/api/leads/export?${currentQuery}`, [currentQuery]);
  const visibleViews = SYSTEM_VIEWS.filter((v) => perms.viewAll || v.key !== "mine");

  return (
    <div className="space-y-4">
      <div className="no-scrollbar -mx-1 flex items-center gap-1 overflow-x-auto px-1 pb-1" role="tablist">
        {visibleViews.map((v) => {
          const active = !activeSaved && activeView === v.key;
          return (
            <button
              key={v.key}
              role="tab"
              aria-selected={active}
              onClick={() => set({ view: v.key === "all" ? null : v.key, status: null, owner: null, source: null, campaign: null, priority: null, q: null })}
              className={cn("relative shrink-0 rounded-md px-3 py-1.5 text-[13px] transition-colors", active ? "text-ink" : "text-mute hover:text-ink")}
            >
              {active && <motion.span layoutId="view-pill" className="absolute inset-0 rounded-md bg-card shadow-rest ring-1 ring-line" transition={{ type: "spring", stiffness: 500, damping: 40 }} />}
              <span className="relative">{t(v.label)}</span>
            </button>
          );
        })}
        {views.map((v) => {
          const active = activeSaved?.id === v.id;
          return (
            <span key={v.id} className="relative flex shrink-0 items-center">
              <button
                role="tab"
                aria-selected={active}
                onClick={() => router.push(`/leads?${v.query}`)}
                className={cn("relative rounded-md py-1.5 pl-3 pr-7 text-[13px]", active ? "text-ink" : "text-mute hover:text-ink")}
              >
                {active && <motion.span layoutId="view-pill" className="absolute inset-0 rounded-md bg-card shadow-rest ring-1 ring-line" />}
                <span className="relative">{v.name}</span>
              </button>
              <button
                aria-label={`${t("common.delete")} ${v.name}`}
                className="absolute right-1.5 rounded p-0.5 text-mute hover:bg-paper-2 hover:text-red"
                onClick={() => start(async () => { await deleteView(v.id); router.refresh(); })}
              >
                <X className="size-3" />
              </button>
            </span>
          );
        })}
      </div>

      <Panel className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <div className="relative min-w-56 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-mute" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("nav.search")} className="pl-9" aria-label={t("common.search")} />
          </div>
          <Button className="md:hidden" aria-expanded={showFilters} onClick={() => setShowFilters((v) => !v)}>
            <SlidersHorizontal className="size-4" aria-hidden /> {t("leads.filters")}{filterCount > 0 && <span className="num rounded-full bg-azure px-1.5 text-[11px] text-white">{filterCount}</span>}
          </Button>
          <div className={cn("w-full grid-cols-2 gap-2 md:contents", showFilters ? "grid" : "hidden")}>
          <Select aria-label={t("common.status")} className="md:w-40" value={sp.get("status") ?? ""} onChange={(e) => set({ status: e.target.value || null })}>
            <option value="">{t("common.status")}: {t("common.all")}</option>
            {STATUSES.map((s) => <option key={s} value={s}>{t(`status.${s}` as DictKey)}</option>)}
          </Select>
          <Select aria-label={t("leads.source")} className="md:w-40" value={sp.get("source") ?? ""} onChange={(e) => set({ source: e.target.value || null })}>
            <option value="">{t("leads.source")}: {t("common.all")}</option>
            {["META_ADS", "GOOGLE_ADS", "MANUAL", "IMPORT"].map((s) => <option key={s} value={s}>{t(`provider.${s}` as DictKey)}</option>)}
          </Select>
          {perms.viewAll && (
            <Select aria-label={t("common.owner")} className="md:w-44" value={sp.get("owner") ?? ""} onChange={(e) => set({ owner: e.target.value || null })}>
              <option value="">{t("common.owner")}: {t("common.all")}</option>
              <option value="none">{t("common.unassigned")}</option>
              {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </Select>
          )}
          <Select aria-label={t("leads.campaign")} className="md:w-48" value={sp.get("campaign") ?? ""} onChange={(e) => set({ campaign: e.target.value || null })}>
            <option value="">{t("leads.campaign")}: {t("common.all")}</option>
            {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
          <Select aria-label={t("leads.sort")} className="md:w-40" value={sp.get("sort") ?? ""} onChange={(e) => set({ sort: e.target.value || null })}>
            <option value="">↓ {t("leads.received")}</option>
            <option value="oldest">↑ {t("leads.received")}</option>
            <option value="followup">{t("leads.nextFollowUp")}</option>
            <option value="priority">{t("leads.priority")}</option>
            <option value="name">{t("leads.name")}</option>
          </Select>
          </div>
          <div className={cn("ml-auto items-center gap-1 md:flex", showFilters ? "flex" : "hidden")}>
            {filtersActive && (
              <Button variant="ghost" size="sm" onClick={() => set({ status: null, owner: null, source: null, campaign: null, priority: null, q: null })}>
                {t("common.reset")}
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={() => setSaveOpen(true)}>
              <BookmarkPlus className="size-4" /> {t("leads.saveView")}
            </Button>
            {perms.export && (
              <a href={exportHref} className={buttonVariants({ variant: "ghost", size: "sm" })} download>
                <Download className="size-4" /> {t("common.export")}
              </a>
            )}
          </div>
        </div>

        <div className={cn("overflow-x-auto transition-opacity duration-150", (pending || busy) && "opacity-55")}>
          {rows.length === 0 ? (
            filtersActive || activeView !== "all" ? (
              <EmptyState icon={<Inbox className="size-6" />} title={t("leads.empty")} hint={t("leads.emptyHint")} />
            ) : (
              <EmptyState icon={<Inbox className="size-6" />} title={t("leads.none")} hint={t("leads.noneHint")} />
            )
          ) : (
            <>
            <ul className="divide-y divide-line/70 md:hidden">
              {rows.map((r) => (
                <li key={r.id} className={cn(fresh.has(r.id) && "animate-arrive")}>
                  <div className="flex items-start gap-3 px-4 py-3">
                    <Link href={`/leads/${r.id}`} className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate font-medium text-ink">{r.fullName || "—"}</span>
                        <StatusBadge status={r.status} />
                        {!r.verified && <UnverifiedBadge />}
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-mute">{[r.productInterest, r.campaignName].filter(Boolean).join(" · ")}</span>
                      <span className="mt-1 flex items-center gap-3 text-xs text-ink-2">
                        <RelTime at={r.submittedAt} />
                        {r.nextFollowUpAt && (
                          <span className={new Date(r.nextFollowUpAt) < new Date() ? "font-medium text-red" : ""}>
                            {t("leads.nextFollowUp")}: <RelTime at={r.nextFollowUpAt} />
                          </span>
                        )}
                      </span>
                    </Link>
                    {r.phone && !r.phone.includes("•") && (
                      <a href={`tel:${r.phone.replace(/[^\d+]/g, "")}`} aria-label={`${t("leads.phone")} ${r.fullName}`} className="flex size-10 shrink-0 items-center justify-center rounded-full bg-azure text-white">
                        <Phone className="size-4" />
                      </a>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            <table className="hidden w-full min-w-[980px] text-[13px] md:table">
              <thead>
                <tr className="border-b border-line bg-paper/60 text-left text-xs text-mute">
                  <th className="w-10 py-2.5 pl-4">
                    <Checkbox
                      label={t("leads.selectAll")}
                      checked={allChecked}
                      indeterminate={!allChecked && someChecked}
                      onChange={(v) => setSelected(v ? new Set(rows.map((r) => r.id)) : new Set())}
                    />
                  </th>
                  <th className="px-3 py-2.5 font-medium">{t("leads.name")}</th>
                  <th className="px-3 py-2.5 font-medium">{t("leads.contact")}</th>
                  <th className="px-3 py-2.5 font-medium">{t("leads.source")}</th>
                  <th className="px-3 py-2.5 font-medium">{t("common.status")}</th>
                  <th className="px-3 py-2.5 font-medium">{t("common.owner")}</th>
                  <th className="px-3 py-2.5 font-medium">{t("leads.received")}</th>
                  <th className="px-4 py-2.5 font-medium">{t("leads.nextFollowUp")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const overdue = r.nextFollowUpAt && new Date(r.nextFollowUpAt) < new Date();
                  const sel = selected.has(r.id);
                  return (
                    <tr
                      key={r.id}
                      onClick={() => router.push(`/leads/${r.id}`)}
                      className={cn("group cursor-pointer border-b border-line/70 last:border-0 transition-colors", fresh.has(r.id) && "animate-arrive", sel ? "bg-lime/25" : "hover:bg-paper/70")}
                    >
                      <td className="py-2.5 pl-4" onClick={(e) => e.stopPropagation()}>
                        <Checkbox label={`${t("leads.select")} ${r.fullName}`} checked={sel} onChange={(v) => toggle(r.id, v)} />
                      </td>
                      <td className="max-w-[240px] px-3 py-2.5">
                        <Link href={`/leads/${r.id}`} onClick={(e) => e.stopPropagation()} className="block truncate font-medium text-ink group-hover:text-azure">
                          {r.fullName || "—"}
                        </Link>
                        <span className="flex items-center gap-1.5 truncate text-xs text-mute">
                          {r.priority !== "NORMAL" && <Badge tone={priorityTone[r.priority]} className="h-[18px] px-1.5 text-[11px]">{t(`priority.${r.priority}` as DictKey)}</Badge>}
                          {r.tags.includes("possible-duplicate") && <Badge tone="red" className="h-[18px] px-1.5 text-[11px]">{t("sub.DUPLICATE")}?</Badge>}
                          <span className="truncate">{r.productInterest ?? r.city ?? ""}</span>
                        </span>
                      </td>
                      <td className="max-w-[220px] px-3 py-2.5">
                        <span className="num block truncate text-ink-2">{r.phone ?? "—"}</span>
                        <span className="block truncate text-xs text-mute">{r.email ?? ""}</span>
                      </td>
                      <td className="max-w-[220px] px-3 py-2.5">
                        <span className="flex items-center gap-2"><ProviderTag provider={r.source} />{!r.verified && <UnverifiedBadge />}</span>
                        <span className="block truncate text-xs text-mute">{r.campaignName ?? ""}</span>
                      </td>
                      <td className="px-3 py-2.5">
                        <StatusBadge status={r.status} />
                        {r.outcome && r.outcome !== "NOT_CONTACTED" && <span className="mt-0.5 block whitespace-nowrap text-xs text-mute">{t(`sub.${r.outcome}` as DictKey)}</span>}
                      </td>
                      <td className="px-3 py-2.5">
                        {r.ownerName ? (
                          <span className="flex items-center gap-2 whitespace-nowrap"><Avatar name={r.ownerName} size={22} />{r.ownerName.split(" ")[0]}</span>
                        ) : (
                          <span className="text-mute">{t("common.unassigned")}</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-ink-2" title={fmtDateTime(r.submittedAt, t.locale)}><RelTime at={r.submittedAt} /></td>
                      <td className={cn("whitespace-nowrap px-4 py-2.5", overdue ? "font-medium text-red" : "text-ink-2")}>
                        {r.nextFollowUpAt ? <RelTime at={r.nextFollowUpAt} /> : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </>
          )}
        </div>

        {total > pageSize && (
          <div className="flex items-center justify-between border-t border-line px-4 py-2.5 text-[13px] text-mute">
            <span className="num">
              {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} {t("common.of")} {total}
            </span>
            <div className="flex gap-1">
              <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => set({ page: String(page - 1) }, { resetPage: false })}>
                <ChevronLeft className="size-4" /> {t("common.previous")}
              </Button>
              <Button size="sm" variant="ghost" disabled={page >= pages} onClick={() => set({ page: String(page + 1) }, { resetPage: false })}>
                {t("common.next")} <ChevronRight className="size-4" />
              </Button>
            </div>
          </div>
        )}
      </Panel>

      <AnimatePresence>
        {selected.size > 0 && (
          <motion.div
            initial={{ y: 24, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 24, opacity: 0 }}
            transition={{ type: "spring", stiffness: 420, damping: 34 }}
            className="fixed bottom-28 left-1/2 lg:bottom-6 z-40 flex -translate-x-1/2 items-center gap-3 rounded-lg bg-azure px-4 py-2.5 text-white shadow-pop"
          >
            <span className="num text-[13px]">{t("leads.selected", { n: selected.size })}</span>
            {perms.assign && (
              <select
                aria-label={t("leads.bulkAssign")}
                className="h-8 rounded-md border border-white/20 bg-white/10 px-2 text-[13px] text-white"
                value=""
                onChange={(e) => {
                  const v = e.target.value;
                  if (!v) return;
                  doBulk(() => bulkAssign([...selected], v === "none" ? null : v), (n) => t("leads.assigned", { n }));
                }}
              >
                <option value="" className="text-ink">{t("leads.bulkAssign")}</option>
                <option value="none" className="text-ink">{t("common.unassigned")}</option>
                {members.filter((m) => ["AGENT", "MANAGER", "ADMIN", "OWNER"].includes(m.role)).map((m) => (
                  <option key={m.id} value={m.id} className="text-ink">{m.name}</option>
                ))}
              </select>
            )}
            {perms.edit && (
              <select
                aria-label={t("leads.bulkStatus")}
                className="h-8 rounded-md border border-white/20 bg-white/10 px-2 text-[13px] text-white"
                value=""
                onChange={(e) => {
                  const v = e.target.value;
                  if (v) doBulk(() => bulkStatus([...selected], v as never), (n) => t("leads.updated", { n }));
                }}
              >
                <option value="" className="text-ink">{t("leads.bulkStatus")}</option>
                {STATUSES.map((s) => <option key={s} value={s} className="text-ink">{t(`status.${s}` as DictKey)}</option>)}
              </select>
            )}
            <button className="rounded p-1 text-white/70 hover:bg-white/10 hover:text-white" onClick={() => setSelected(new Set())} aria-label={t("common.close")}>
              <X className="size-4" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <Dialog open={saveOpen} onOpenChange={setSaveOpen} title={t("leads.saveView")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const r = await saveView(viewName, currentQuery);
              if (!r.ok) return void toast.error(r.error);
              toast.success(t("leads.viewSaved"));
              setSaveOpen(false);
              setViewName("");
              router.refresh();
            });
          }}
        >
          <Field label={t("leads.viewName")}>
            <Input value={viewName} onChange={(e) => setViewName(e.target.value)} autoFocus maxLength={60} required />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setSaveOpen(false)}>{t("common.cancel")}</Button>
            <Button type="submit" variant="primary" loading={busy}>{t("common.save")}</Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
