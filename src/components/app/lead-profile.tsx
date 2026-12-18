"use client";
import { RelTime } from "@/components/ui/rel-time";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  CalendarPlus,
  Check,
  CircleDot,
  Copy,
  GitMerge,
  MessageSquareText,
  Pencil,
  Phone,
  PhoneCall,
  Sparkles,
  Tag,
  Trophy,
  UserRound,
  X,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { Avatar, Checkbox, Tip } from "@/components/ui/misc";
import { Panel, PanelHeader } from "@/components/ui/panel";
import { fmtDateTime, fmtMoney } from "@/lib/format";
import { useT } from "@/lib/i18n/client";
import type { DictKey } from "@/lib/i18n/dict";
import { cn } from "@/lib/utils";
import {
  addNote,
  completeTask,
  logCall,
  markLost,
  markWon,
  mergeLeads,
  scheduleFollowUp,
  searchLeadsForMerge,
  updateLead,
} from "@/server/lead-actions";
import { priorityTone, ProviderTag, StatusBadge, UnverifiedBadge } from "./status";

type Lead = {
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
  ownerId: string | null;
  tags: string[];
  submittedAt: Date;
  firstContactedAt: Date | null;
  convertedAt: Date | null;
  dealValue: number | null;
  lostReason: string | null;
  externalLeadId: string | null;
  customFields: Record<string, string>;
  rawPayload: unknown;
  verified: boolean;
};
type Item = { id: string; kind: string; at: Date; user: string | null; data: Record<string, unknown> };
type Task = { id: string; title: string; dueAt: Date; kind: string; assignee: string | null };
type Member = { id: string; name: string; role: string };

const PIPELINE = ["NEW", "CONTACTING", "QUALIFIED", "APPOINTMENT", "WON"] as const;
const OUTCOMES = ["NOT_CONTACTED", "ANSWERED", "NO_ANSWER", "BUSY", "INVALID_NUMBER", "INTERESTED", "CALLBACK", "NOT_INTERESTED", "UNQUALIFIED", "CUSTOMER", "ARCHIVED"];
const CALL_OUTCOMES = ["ANSWERED", "NO_ANSWER", "BUSY", "VOICEMAIL", "CALLBACK_REQUESTED", "INVALID_NUMBER"] as const;

function defaultDue(hours = 24) {
  const d = new Date(Date.now() + hours * 3600_000);
  d.setMinutes(0, 0, 0);
  if (hours >= 24) d.setHours(10);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function LeadProfile({
  lead,
  ownerName,
  attribution,
  answers,
  tasks,
  timeline,
  members,
  customFields,
  currency,
  timezone,
  perms,
}: {
  lead: Lead;
  ownerName: string | null;
  attribution: { campaign: { id: string; name: string } | null; adGroup: string | null; ad: string | null; form: string | null; account: string | null };
  answers: { id: string; label: string; value: string }[];
  tasks: Task[];
  timeline: Item[];
  members: Member[];
  customFields: { key: string; label: string }[];
  currency: string;
  timezone: string;
  perms: { edit: boolean; assign: boolean; merge: boolean };
}) {
  const t = useT();
  const router = useRouter();
  const sp = useSearchParams();
  const [pending, start] = useTransition();
  const [composer, setComposer] = useState<"call" | "note" | "task" | null>(perms.edit ? "call" : null);
  const [dialog, setDialog] = useState<"won" | "lost" | "merge" | "edit" | null>(null);
  const [doneIds, setDoneIds] = useState<Set<string>>(new Set());
  const closed = ["WON", "LOST", "DISQUALIFIED"].includes(lead.status);

  const act = (fn: () => Promise<{ ok: boolean; error?: string }>, success: string, after?: () => void) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return void toast.error(r.error);
      toast.success(success);
      after?.();
      router.refresh();
    });

  const setStatus = (status: string) => {
    if (status === lead.status) return;
    if (status === "WON") return setDialog("won");
    act(() => updateLead(lead.id, { status: status as never }), t("lead.event.status", { to: t(`status.${status}` as DictKey) }));
  };

  const stepIndex = PIPELINE.indexOf(lead.status as (typeof PIPELINE)[number]);

  return (
    <div className={cn("transition-opacity", pending && "opacity-80")}>
      <Link href="/leads" className="mb-4 inline-flex items-center gap-1.5 text-[13px] text-mute hover:text-ink">
        <ArrowLeft className="size-4" /> {t("lead.back")}
      </Link>
      {sp.get("merged") && (
        <div className="mb-4 rounded-md border border-amber/30 bg-amber-soft px-4 py-2.5 text-[13px] text-amber">{t("lead.merged")}</div>
      )}

      <div className="mb-6 flex flex-wrap items-start justify-between gap-6">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-[30px] font-semibold leading-tight">{lead.fullName || "—"}</h1>
            <StatusBadge status={lead.status} />
            {!lead.verified && <UnverifiedBadge />}
            {lead.priority !== "NORMAL" && <Badge tone={priorityTone[lead.priority]}>{t(`priority.${lead.priority}` as DictKey)}</Badge>}
            {lead.tags.includes("possible-duplicate") && <Badge tone="red">{t("sub.DUPLICATE")}?</Badge>}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-mute">
            <ProviderTag provider={lead.source} />
            <span title={fmtDateTime(lead.submittedAt, t.locale, timezone)}>{t("leads.received")} <RelTime at={lead.submittedAt} /></span>
            {lead.productInterest && <span className="text-ink-2">{lead.productInterest}</span>}
            {lead.city && <span>{lead.city}</span>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {lead.phone && (
            <a href={`tel:${lead.phone.replace(/[^\d+]/g, "")}`} className="inline-flex h-9 items-center gap-1.5 rounded-md border border-line bg-card px-3 text-sm hover:border-line-2">
              <Phone className="size-4" /> <span className="num">{lead.phone}</span>
            </a>
          )}
          {perms.edit && !closed && (
            <>
              <Button variant="lime" onClick={() => setDialog("won")}><Trophy className="size-4" />{t("lead.markWon")}</Button>
              <Tip content={t("status.LOST")}><Button variant="secondary" size="icon" onClick={() => setDialog("lost")} aria-label={t("status.LOST")}><XCircle className="size-4" /></Button></Tip>
            </>
          )}
          {perms.merge && (
            <Tip content={t("lead.merge")}><Button variant="secondary" size="icon" onClick={() => setDialog("merge")} aria-label={t("lead.merge")}><GitMerge className="size-4" /></Button></Tip>
          )}
        </div>
      </div>

      {/* Pipeline stepper */}
      <Panel className="mb-6 p-2">
        <ol className="relative flex gap-1">
          {PIPELINE.map((st, i) => {
            const reached = stepIndex >= i && !["LOST", "DISQUALIFIED"].includes(lead.status);
            const current = lead.status === st;
            return (
              <li key={st} className={cn("relative min-w-0 sm:flex-1", current ? "flex-[3]" : "flex-1")}>
                <button
                  disabled={!perms.edit || pending}
                  onClick={() => setStatus(st)}
                  className={cn(
                    "relative flex h-11 w-full items-center justify-center gap-2 overflow-hidden rounded-md text-[13px] font-medium transition-colors disabled:cursor-default",
                    reached ? (st === "WON" ? "text-ink" : "text-white") : "text-mute hover:bg-paper-2 hover:text-ink",
                  )}
                  aria-label={t(`status.${st}` as DictKey)}
                  aria-current={current ? "step" : undefined}
                >
                  {reached && (
                    <motion.span
                      layout
                      initial={false}
                      className={cn("absolute inset-0", st === "WON" ? "bg-lime" : "bg-azure")}
                      style={{ opacity: current ? 1 : 0.82 }}
                      transition={{ type: "spring", stiffness: 380, damping: 34 }}
                    />
                  )}
                  <span className="relative flex items-center gap-1.5">
                    {reached && !current ? <Check className="size-3.5" /> : current ? <CircleDot className="size-3.5" /> : null}
                    {!reached && <span className="num sm:hidden">{i + 1}</span>}
                    <span className={cn(!current && "max-sm:hidden")}>{t(`status.${st}` as DictKey)}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
        {["LOST", "DISQUALIFIED"].includes(lead.status) && (
          <p className="px-3 pt-2 pb-1 text-[13px] text-red">
            {t(`status.${lead.status}` as DictKey)}
            {lead.lostReason ? ` · ${lead.lostReason}` : ""}
          </p>
        )}
        {lead.status === "WON" && lead.dealValue != null && (
          <p className="px-3 pt-2 pb-1 text-[13px] text-green">{t("lead.event.won", { value: fmtMoney(lead.dealValue, currency, t.locale) })}</p>
        )}
      </Panel>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.5fr)_minmax(340px,1fr)] [&>*]:min-w-0">
        {/* left: composer + timeline */}
        <div className="space-y-6">
          {perms.edit && (
            <Panel>
              <div className="no-scrollbar flex gap-1 overflow-x-auto border-b border-line p-2" role="tablist">
                {(
                  [
                    ["call", PhoneCall, t("lead.logCall")],
                    ["note", MessageSquareText, t("lead.addNote")],
                    ["task", CalendarPlus, t("lead.scheduleFollowUp")],
                  ] as const
                ).map(([k, Icon, label]) => (
                  <button
                    key={k}
                    role="tab"
                    aria-selected={composer === k}
                    onClick={() => setComposer(composer === k ? null : k)}
                    className={cn("relative flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-md px-3 text-[13px] font-medium", composer === k ? "text-ink" : "text-mute hover:text-ink")}
                  >
                    {composer === k && <motion.span layoutId="composer-tab" className="absolute inset-0 rounded-md bg-paper-2" transition={{ type: "spring", stiffness: 500, damping: 40 }} />}
                    <Icon className="relative size-4 max-sm:hidden" />
                    <span className="relative">{label}</span>
                  </button>
                ))}
              </div>
              <AnimatePresence initial={false} mode="wait">
                {composer && (
                  <motion.div
                    key={composer}
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.18 }}
                    className="overflow-hidden"
                  >
                    <div className="p-4">
                      {composer === "call" && <CallForm onDone={(msg) => toast.success(msg)} leadId={lead.id} />}
                      {composer === "note" && <NoteForm leadId={lead.id} />}
                      {composer === "task" && <TaskForm leadId={lead.id} members={perms.assign ? members : []} defaultAssignee={lead.ownerId} />}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </Panel>
          )}

          <Panel>
            <PanelHeader title={t("lead.timeline")} />
            <Timeline items={timeline} currency={currency} timezone={timezone} />
          </Panel>
        </div>

        {/* right: details */}
        <div className="space-y-6">
          <Panel>
            <PanelHeader
              title={t("lead.details")}
              action={perms.edit ? <Button size="iconSm" variant="ghost" onClick={() => setDialog("edit")} aria-label={t("common.edit")}><Pencil className="size-3.5" /></Button> : null}
            />
            <dl className="grid grid-cols-[120px_1fr] gap-x-4 gap-y-3 px-5 pb-5 text-[13px]">
              <dt className="pt-2 text-mute">{t("common.owner")}</dt>
              <dd>
                {perms.assign ? (
                  <Select
                    value={lead.ownerId ?? ""}
                    onChange={(e) => act(() => updateLead(lead.id, { ownerId: e.target.value || null }), t("common.saved"))}
                    aria-label={t("common.owner")}
                  >
                    <option value="">{t("common.unassigned")}</option>
                    {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                  </Select>
                ) : (
                  <span className="flex items-center gap-2 pt-1.5">{ownerName ? <><Avatar name={ownerName} size={22} />{ownerName}</> : t("common.unassigned")}</span>
                )}
              </dd>
              <dt className="pt-2 text-mute">{t("leads.priority")}</dt>
              <dd>
                <Select disabled={!perms.edit} value={lead.priority} onChange={(e) => act(() => updateLead(lead.id, { priority: e.target.value as never }), t("common.saved"))} aria-label={t("leads.priority")}>
                  {["LOW", "NORMAL", "HIGH", "URGENT"].map((p) => <option key={p} value={p}>{t(`priority.${p}` as DictKey)}</option>)}
                </Select>
              </dd>
              <dt className="pt-2 text-mute">{t("common.status")}</dt>
              <dd>
                <Select disabled={!perms.edit} value={lead.outcome ?? "NOT_CONTACTED"} onChange={(e) => act(() => updateLead(lead.id, { outcome: e.target.value as never }), t("common.saved"))} aria-label={t("common.status")}>
                  {OUTCOMES.map((o) => <option key={o} value={o}>{t(`sub.${o}` as DictKey)}</option>)}
                </Select>
              </dd>
              <dt className="text-mute">{t("leads.phone")}</dt>
              <dd className="num flex items-center gap-1.5 break-all">{lead.phone ?? "—"}{lead.phone && <CopyBtn value={lead.phone} />}</dd>
              <dt className="text-mute">{t("leads.email")}</dt>
              <dd className="flex items-center gap-1.5 break-all">
                {lead.email ? <a href={`mailto:${lead.email}`} className="text-azure hover:underline">{lead.email}</a> : "—"}
                {lead.email && <CopyBtn value={lead.email} />}
              </dd>
              <dt className="text-mute">{t("leads.city")}</dt>
              <dd>{lead.city ?? "—"}</dd>
              <dt className="text-mute">{t("lead.firstContact")}</dt>
              <dd>{lead.firstContactedAt ? fmtDateTime(lead.firstContactedAt, t.locale, timezone) : "—"}</dd>
              <dt className="pt-1 text-mute">{t("leads.tags")}</dt>
              <dd><TagEditor leadId={lead.id} tags={lead.tags} editable={perms.edit} /></dd>
            </dl>
          </Panel>

          {tasks.length > 0 && (
            <Panel>
              <PanelHeader title={t("lead.tasks")} />
              <ul className="px-5 pb-4">
                {tasks.map((x) => {
                  const overdue = new Date(x.dueAt) < new Date();
                  const isDone = doneIds.has(x.id);
                  return (
                    <li key={x.id} className="flex items-start gap-3 border-t border-line/70 py-2.5 first:border-0">
                      <Checkbox
                        className="mt-0.5"
                        label={t("activities.markDone")}
                        checked={isDone}
                        onChange={() => {
                          if (isDone) return;
                          setDoneIds((d) => new Set(d).add(x.id));
                          act(() => completeTask(x.id), t("activities.completed"));
                        }}
                      />
                      <div className={cn("min-w-0 flex-1 transition-opacity", isDone && "opacity-50")}>
                        <p className={cn("text-[13px] font-medium", isDone && "line-through")}>{x.title}</p>
                        <p className={cn("text-xs", overdue ? "text-red" : "text-mute")}>
                          {fmtDateTime(x.dueAt, t.locale, timezone)} · {x.assignee ?? t("common.unassigned")}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Panel>
          )}

          <Panel>
            <PanelHeader title={t("lead.attribution")} />
            {!lead.verified && <p className="mx-5 mb-4 rounded-md bg-amber-soft px-3 py-2 text-[13px] text-amber">{t("leads.unverifiedHint")}</p>}
            <dl className="grid grid-cols-[120px_1fr] gap-x-4 gap-y-2.5 px-5 pb-5 text-[13px]">
              <dt className="text-mute">{t("leads.source")}</dt>
              <dd><ProviderTag provider={lead.source} /></dd>
              <dt className="text-mute">{t("lead.adAccount")}</dt>
              <dd>{attribution.account ?? <span className="text-mute">{t("lead.unattributed")}</span>}</dd>
              <dt className="text-mute">{t("leads.campaign")}</dt>
              <dd>{attribution.campaign ? <Link className="text-azure hover:underline" href={`/campaigns/${attribution.campaign.id}`}>{attribution.campaign.name}</Link> : <span className="text-mute">{t("lead.unattributed")}</span>}</dd>
              <dt className="text-mute">{t("lead.adGroup")}</dt>
              <dd>{attribution.adGroup ?? "—"}</dd>
              <dt className="text-mute">{t("lead.ad")}</dt>
              <dd>{attribution.ad ?? "—"}</dd>
              <dt className="text-mute">{t("lead.form")}</dt>
              <dd>{attribution.form ?? "—"}</dd>
              <dt className="text-mute">{t("lead.submitted")}</dt>
              <dd>{fmtDateTime(lead.submittedAt, t.locale, timezone)}</dd>
              {lead.externalLeadId && (
                <>
                  <dt className="text-mute">{t("lead.externalId")}</dt>
                  <dd className="num break-all text-xs text-ink-2">{lead.externalLeadId}</dd>
                </>
              )}
            </dl>
          </Panel>

          <Panel>
            <PanelHeader title={t("lead.answers")} />
            {answers.length === 0 ? (
              <p className="px-5 pb-5 text-[13px] text-mute">{t("lead.noAnswers")}</p>
            ) : (
              <dl className="px-5 pb-5 text-[13px]">
                {answers.map((a) => (
                  <div key={a.id} className="border-t border-line/70 py-2 first:border-0 first:pt-0">
                    <dt className="text-xs text-mute">{a.label}</dt>
                    <dd className="mt-0.5 text-ink">{a.value || "—"}</dd>
                  </div>
                ))}
              </dl>
            )}
          </Panel>

          {customFields.length > 0 && (
            <Panel>
              <PanelHeader title={t("lead.customFields")} />
              <CustomFieldsForm leadId={lead.id} fields={customFields} values={lead.customFields} editable={perms.edit} />
            </Panel>
          )}

          {lead.rawPayload != null && (
            <details className="rounded-lg border border-line bg-card">
              <summary className="cursor-pointer px-5 py-3 text-[13px] font-medium text-ink-2">{t("lead.rawPayload")}</summary>
              <pre className="scrollbar-thin max-h-80 overflow-auto border-t border-line px-5 py-3 text-xs leading-relaxed text-ink-2">{JSON.stringify(lead.rawPayload, null, 2)}</pre>
            </details>
          )}
        </div>
      </div>

      <WonDialog open={dialog === "won"} onOpenChange={(v) => setDialog(v ? "won" : null)} leadId={lead.id} currency={currency} />
      <LostDialog open={dialog === "lost"} onOpenChange={(v) => setDialog(v ? "lost" : null)} leadId={lead.id} />
      {perms.merge && <MergeDialog open={dialog === "merge"} onOpenChange={(v) => setDialog(v ? "merge" : null)} leadId={lead.id} />}
      <EditDialog open={dialog === "edit"} onOpenChange={(v) => setDialog(v ? "edit" : null)} lead={lead} />
    </div>
  );
}

/* ---------------------------------------------------------------- pieces */

function CopyBtn({ value }: { value: string }) {
  const [ok, setOk] = useState(false);
  return (
    <button
      className="rounded p-1 text-mute hover:bg-paper-2 hover:text-ink"
      aria-label="Copy"
      onClick={async () => {
        await navigator.clipboard.writeText(value);
        setOk(true);
        setTimeout(() => setOk(false), 1200);
      }}
    >
      {ok ? <Check className="size-3.5 text-green" /> : <Copy className="size-3.5" />}
    </button>
  );
}

function CallForm({ leadId, onDone }: { leadId: string; onDone: (m: string) => void }) {
  const t = useT();
  const router = useRouter();
  const [outcome, setOutcome] = useState<(typeof CALL_OUTCOMES)[number]>("ANSWERED");
  const [withFollowUp, setWithFollowUp] = useState(false);
  const [pending, start] = useTransition();
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const fd = new FormData(form);
        start(async () => {
          const r = await logCall(leadId, {
            outcome,
            durationMin: fd.get("duration") ? Number(fd.get("duration")) : undefined,
            notes: String(fd.get("notes") ?? ""),
            followUpAt: withFollowUp ? String(fd.get("followUpAt") ?? "") : "",
          });
          if (!r.ok) return void toast.error(r.error);
          form.reset();
          setWithFollowUp(false);
          onDone(t("lead.callLogged"));
          router.refresh();
        });
      }}
    >
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t("common.status")}>
        {CALL_OUTCOMES.map((o) => (
          <button
            type="button"
            key={o}
            role="radio"
            aria-checked={outcome === o}
            onClick={() => {
              setOutcome(o);
              if (["NO_ANSWER", "BUSY", "VOICEMAIL", "CALLBACK_REQUESTED"].includes(o)) setWithFollowUp(true);
            }}
            className={cn(
              "h-8 rounded-full border px-3 text-[13px] transition-colors",
              outcome === o ? "border-azure bg-azure text-white" : "border-line bg-card text-ink-2 hover:border-line-2",
            )}
          >
            {t(`outcome.${o}` as DictKey)}
          </button>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-[140px_1fr]">
        <Field label={t("lead.duration")}><Input name="duration" type="number" min={0} max={600} step={0.5} inputMode="decimal" /></Field>
        <Field label={t("lead.callNotes")}><Input name="notes" maxLength={4000} /></Field>
      </div>
      <label className="flex items-center gap-2 text-[13px] text-ink-2">
        <input type="checkbox" className="size-4 accent-azure" checked={withFollowUp} onChange={(e) => setWithFollowUp(e.target.checked)} />
        {t("lead.scheduleFollowUp")}
      </label>
      <AnimatePresence initial={false}>
        {withFollowUp && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
            <Field label={t("lead.due")} className="max-w-60"><Input name="followUpAt" type="datetime-local" defaultValue={defaultDue(outcome === "NO_ANSWER" || outcome === "BUSY" ? 3 : 24)} required /></Field>
          </motion.div>
        )}
      </AnimatePresence>
      <div className="flex justify-end">
        <Button type="submit" variant="primary" loading={pending}><PhoneCall className="size-4" />{t("lead.logCall")}</Button>
      </div>
    </form>
  );
}

function NoteForm({ leadId }: { leadId: string }) {
  const t = useT();
  const router = useRouter();
  const [body, setBody] = useState("");
  const [pending, start] = useTransition();
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await addNote(leadId, body);
          if (!r.ok) return void toast.error(r.error);
          setBody("");
          toast.success(t("lead.noteAdded"));
          router.refresh();
        });
      }}
    >
      <Textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder={t("lead.notePlaceholder")} maxLength={4000} required aria-label={t("lead.addNote")} />
      <div className="flex justify-end"><Button type="submit" variant="primary" loading={pending}>{t("lead.addNote")}</Button></div>
    </form>
  );
}

function TaskForm({ leadId, members, defaultAssignee }: { leadId: string; members: Member[]; defaultAssignee: string | null }) {
  const t = useT();
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const fd = new FormData(form);
        start(async () => {
          const r = await scheduleFollowUp(leadId, {
            title: String(fd.get("title")),
            dueAt: String(fd.get("dueAt")),
            kind: String(fd.get("kind")) as never,
            assigneeId: fd.get("assigneeId") ? String(fd.get("assigneeId")) : undefined,
          });
          if (!r.ok) return void toast.error(r.error);
          form.reset();
          toast.success(t("lead.followUpScheduled"));
          router.refresh();
        });
      }}
    >
      <Field label={t("lead.followUpTitle")}><Input name="title" required minLength={2} maxLength={200} /></Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t("lead.due")}><Input name="dueAt" type="datetime-local" defaultValue={defaultDue()} required /></Field>
        <Field label="Type">
          <Select name="kind" defaultValue="FOLLOW_UP">
            <option value="FOLLOW_UP">{t("lead.scheduleFollowUp")}</option>
            <option value="CALLBACK">{t("outcome.CALLBACK_REQUESTED")}</option>
            <option value="TODO">To-do</option>
          </Select>
        </Field>
        {members.length > 0 && (
          <Field label={t("common.owner")}>
            <Select name="assigneeId" defaultValue={defaultAssignee ?? ""}>
              {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </Select>
          </Field>
        )}
      </div>
      <div className="flex justify-end"><Button type="submit" variant="primary" loading={pending}><CalendarPlus className="size-4" />{t("lead.scheduleFollowUp")}</Button></div>
    </form>
  );
}

function TagEditor({ leadId, tags, editable }: { leadId: string; tags: string[]; editable: boolean }) {
  const t = useT();
  const router = useRouter();
  const [value, setValue] = useState("");
  const [pending, start] = useTransition();
  const save = (next: string[]) =>
    start(async () => {
      const r = await updateLead(leadId, { tags: next });
      if (!r.ok) toast.error(r.error);
      router.refresh();
    });
  return (
    <div className={cn("flex flex-wrap items-center gap-1.5", pending && "opacity-60")}>
      {tags.map((tag) => (
        <span key={tag} className="inline-flex h-6 items-center gap-1 rounded-full bg-paper-2 pl-2 pr-1 text-xs text-ink-2">
          <Tag className="size-3" />{tag}
          {editable && (
            <button aria-label={`Remove ${tag}`} className="rounded-full p-0.5 hover:bg-line" onClick={() => save(tags.filter((x) => x !== tag))}>
              <X className="size-3" />
            </button>
          )}
        </span>
      ))}
      {editable && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const v = value.trim().toLowerCase();
            if (v && !tags.includes(v)) save([...tags, v]);
            setValue("");
          }}
        >
          <input value={value} onChange={(e) => setValue(e.target.value)} placeholder="+ tag" aria-label={t("leads.tags")} maxLength={40} className="h-6 w-20 rounded-full border border-dashed border-line-2 bg-transparent px-2 text-xs focus:w-32 focus:border-azure focus:outline-none" />
        </form>
      )}
    </div>
  );
}

function CustomFieldsForm({ leadId, fields, values, editable }: { leadId: string; fields: { key: string; label: string }[]; values: Record<string, string>; editable: boolean }) {
  const t = useT();
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <form
      className="space-y-3 px-5 pb-5"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        const cf = Object.fromEntries(fields.map((f) => [f.key, String(fd.get(f.key) ?? "")]));
        start(async () => {
          const r = await updateLead(leadId, { customFields: cf });
          if (!r.ok) return void toast.error(r.error);
          toast.success(t("common.saved"));
          router.refresh();
        });
      }}
    >
      {fields.map((f) => (
        <Field key={f.key} label={f.label}><Input name={f.key} defaultValue={values[f.key] ?? ""} disabled={!editable} maxLength={500} /></Field>
      ))}
      {editable && <div className="flex justify-end"><Button type="submit" size="sm" loading={pending}>{t("common.save")}</Button></div>}
    </form>
  );
}

const ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  created: Sparkles,
  status: CircleDot,
  assigned: UserRound,
  priority: CircleDot,
  call: PhoneCall,
  note: MessageSquareText,
  task: CalendarPlus,
  taskDone: Check,
  merged: GitMerge,
  won: Trophy,
  updated: Pencil,
};

function Timeline({ items, currency, timezone }: { items: Item[]; currency: string; timezone: string }) {
  const t = useT();
  const text = (it: Item) => {
    const d = it.data;
    switch (it.kind) {
      case "created": return t("lead.event.created", { source: t(`provider.${String(d.source)}` as DictKey) });
      case "status": return t("lead.event.status", { to: t(`status.${String(d.to)}` as DictKey) }) + (d.reason ? ` · ${d.reason}` : "");
      case "assigned": return d.to ? t("lead.event.assigned", { to: String(d.toName ?? "—") }) : t("common.unassigned");
      case "priority": return t("lead.event.priority", { to: t(`priority.${String(d.to)}` as DictKey) });
      case "call": return t("lead.event.call", { outcome: t(`outcome.${String(d.outcome)}` as DictKey) });
      case "task": return t("lead.event.task", { title: String(d.title ?? "") });
      case "taskDone": return t("lead.event.taskDone", { title: String(d.title ?? "") });
      case "merged": return `${t("lead.event.merged")}${d.fromName ? `: ${d.fromName}` : ""}`;
      case "won": return t("lead.event.won", { value: fmtMoney(Number(d.value ?? 0), currency, t.locale) });
      case "updated": return t("lead.event.updated");
      case "note": return t("lead.event.note");
      default: return it.kind;
    }
  };
  return (
    <ol className="relative px-5 pb-5">
      <span className="absolute left-[33px] top-2 bottom-6 w-px bg-line" aria-hidden />
      {items.map((it) => {
        const Icon = ICONS[it.kind] ?? CircleDot;
        const tone = it.kind === "won" ? "bg-lime text-ink" : it.kind === "call" ? "bg-azure text-white" : it.kind === "note" ? "bg-azure-soft text-azure" : "bg-paper-2 text-ink-2";
        return (
          <li key={it.id} className="relative flex gap-3 py-2.5">
            <span className={cn("relative z-10 mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full ring-4 ring-card", tone)}>
              <Icon className="size-3.5" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <p className="text-[13px] text-ink">{text(it)}</p>
                <RelTime at={it.at} tz={timezone} className="text-xs text-mute" />
              </div>
              {it.user && <p className="text-xs text-mute">{it.user}</p>}
              {it.kind === "note" && <p className="mt-1.5 whitespace-pre-wrap rounded-md bg-paper px-3 py-2 text-[13px] leading-relaxed text-ink-2">{String(it.data.body)}</p>}
              {it.kind === "call" && typeof it.data.notes === "string" && it.data.notes && <p className="mt-1 text-[13px] text-ink-2">{it.data.notes}</p>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function WonDialog({ open, onOpenChange, leadId, currency }: { open: boolean; onOpenChange: (v: boolean) => void; leadId: string; currency: string }) {
  const t = useT();
  const router = useRouter();
  const [value, setValue] = useState("");
  const [pending, start] = useTransition();
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t("lead.markWon")}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const r = await markWon(leadId, Number(value || 0));
            if (!r.ok) return void toast.error(r.error);
            toast.success(t("status.WON"));
            onOpenChange(false);
            router.refresh();
          });
        }}
      >
        <Field label={`${t("lead.dealValue")} (${currency})`}><Input type="number" min={0} step="0.01" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} autoFocus /></Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>{t("common.cancel")}</Button>
          <Button type="submit" variant="lime" loading={pending}><Trophy className="size-4" />{t("lead.markWon")}</Button>
        </div>
      </form>
    </Dialog>
  );
}

function LostDialog({ open, onOpenChange, leadId }: { open: boolean; onOpenChange: (v: boolean) => void; leadId: string }) {
  const t = useT();
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [status, setStatus] = useState<"LOST" | "DISQUALIFIED">("LOST");
  const [pending, start] = useTransition();
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t(`status.${status}` as DictKey)}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const r = await markLost(leadId, reason, status);
            if (!r.ok) return void toast.error(r.error);
            toast.success(t(`status.${status}` as DictKey));
            onOpenChange(false);
            router.refresh();
          });
        }}
      >
        <div className="flex gap-2">
          {(["LOST", "DISQUALIFIED"] as const).map((s) => (
            <button type="button" key={s} onClick={() => setStatus(s)} className={cn("h-8 rounded-full border px-3 text-[13px]", status === s ? "border-azure bg-azure text-white" : "border-line text-ink-2")}>
              {t(`status.${s}` as DictKey)}
            </button>
          ))}
        </div>
        <Field label={t("lead.lostReason")}><Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} /></Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>{t("common.cancel")}</Button>
          <Button type="submit" variant="danger" loading={pending}>{t(`status.${status}` as DictKey)}</Button>
        </div>
      </form>
    </Dialog>
  );
}

function MergeDialog({ open, onOpenChange, leadId }: { open: boolean; onOpenChange: (v: boolean) => void; leadId: string }) {
  const t = useT();
  const router = useRouter();
  const [q, setQ] = useState("");
  const [results, setResults] = useState<{ id: string; fullName: string; phone: string | null; email: string | null }[]>([]);
  const [target, setTarget] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const search = useMemo(
    () => (v: string) =>
      start(async () => {
        if (v.trim().length < 2) return setResults([]);
        const r = await searchLeadsForMerge(v, leadId);
        if (r.ok) setResults(r.data ?? []);
      }),
    [leadId],
  );
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t("lead.merge")} description={t("lead.mergeHint")}>
      <div className="space-y-3">
        <Input value={q} onChange={(e) => { setQ(e.target.value); search(e.target.value); }} placeholder={t("nav.search")} autoFocus aria-label={t("lead.mergeTarget")} />
        <ul className="space-y-1">
          {results.map((r) => (
            <li key={r.id}>
              <button onClick={() => setTarget(r.id)} className={cn("w-full rounded-md border px-3 py-2 text-left text-[13px]", target === r.id ? "border-azure bg-green-soft" : "border-line hover:border-line-2")}>
                <span className="block font-medium">{r.fullName}</span>
                <span className="block text-xs text-mute">{[r.phone, r.email].filter(Boolean).join(" · ")}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>{t("common.cancel")}</Button>
          <Button
            variant="primary"
            disabled={!target}
            loading={pending}
            onClick={() =>
              start(async () => {
                const r = await mergeLeads(leadId, target!);
                if (!r.ok) return void toast.error(r.error);
                toast.success(t("lead.merged"));
                onOpenChange(false);
                router.push(`/leads/${r.data!.id}`);
              })
            }
          >
            <GitMerge className="size-4" />{t("lead.merge")}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function EditDialog({ open, onOpenChange, lead }: { open: boolean; onOpenChange: (v: boolean) => void; lead: Lead }) {
  const t = useT();
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t("common.edit")} side="right">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          const fd = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
          start(async () => {
            const r = await updateLead(lead.id, {
              fullName: fd.fullName,
              phone: fd.phone || null,
              email: fd.email || null,
              city: fd.city || null,
              productInterest: fd.productInterest || null,
            });
            if (!r.ok) return void toast.error(r.error);
            toast.success(t("common.saved"));
            onOpenChange(false);
            router.refresh();
          });
        }}
      >
        <Field label={t("leads.name")}><Input name="fullName" defaultValue={lead.fullName} required /></Field>
        <Field label={t("leads.phone")}><Input name="phone" type="tel" defaultValue={lead.phone ?? ""} /></Field>
        <Field label={t("leads.email")}><Input name="email" type="email" defaultValue={lead.email ?? ""} /></Field>
        <Field label={t("leads.city")}><Input name="city" defaultValue={lead.city ?? ""} /></Field>
        <Field label={t("leads.interest")}><Input name="productInterest" defaultValue={lead.productInterest ?? ""} /></Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>{t("common.cancel")}</Button>
          <Button type="submit" variant="primary" loading={pending}>{t("common.save")}</Button>
        </div>
      </form>
    </Dialog>
  );
}


