"use client";
import { RelTime } from "@/components/ui/rel-time";
import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, CheckCircle2, FlaskConical, Loader2, MoreHorizontal, Plug, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { Checkbox } from "@/components/ui/misc";
import { EmptyState, Panel, PanelHeader } from "@/components/ui/panel";
import { fmtDateTime, fmtMoney } from "@/lib/format";
import { useT } from "@/lib/i18n/client";
import type { DictKey } from "@/lib/i18n/dict";
import { cn } from "@/lib/utils";
import { checkConnection, disconnect, removePending, saveAccountSelection, setAccountPaused, startConnect, syncNow } from "@/server/integration-actions";
import { providerColor } from "@/lib/providers";
import { SheetPanel, type Sheet } from "./sheet-panel";
import { ProviderTag } from "./status";

type Account = { id: string; name: string; externalId: string; currency: string | null; selected: boolean; paused: boolean; lastSyncAt: Date | null; spent: number | null };
type Conn = { id: string; provider: "META_ADS" | "GOOGLE_ADS"; status: string; label: string | null; lastSyncAt: Date | null; lastVerifiedAt: Date | null; lastError: string | null; leadsBlocked: boolean; createdAt: Date; accounts: Account[] };
type Job = { id: string; kind: string; status: string; rows: number; error: string | null; errorClass: string | null; trigger: string; createdAt: Date; startedAt: Date | null; finishedAt: Date | null; account: string | null; provider: string | null };

const connTone: Record<string, Tone> = { ACTIVE: "green", PENDING: "amber", PAUSED: "neutral", REAUTH_REQUIRED: "red", ERROR: "red", REVOKED: "neutral" };
const jobTone: Record<string, Tone> = { QUEUED: "neutral", RUNNING: "azure", SUCCESS: "green", PARTIAL: "amber", FAILED: "red" };

export function IntegrationsView({ mode, workerAlive, canManage, sheet, justConnected, error, connections, jobs }: { mode: "live" | "sandbox"; workerAlive: boolean; canManage: boolean; sheet: Sheet; justConnected: string | null; error: string | null; connections: Conn[]; jobs: Job[] }) {
  const t = useT();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [connecting, setConnecting] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Conn | null>(null);
  const active = jobs.some((j) => j.status === "RUNNING" || j.status === "QUEUED");

  useEffect(() => {
    if (justConnected) toast.success(t("integrations.connected"));
    if (error) toast.error(t(error === "accounts" ? "integrations.wrongLogin" : "integrations.connectFailed"), { duration: 12_000 });
    if (justConnected || error) router.replace("/integrations", { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Live progress while jobs run.
  useEffect(() => {
    if (!active) return;
    const h = setInterval(() => router.refresh(), 2500);
    return () => clearInterval(h);
  }, [active, router]);

  const connect = (provider: "META_ADS" | "GOOGLE_ADS", replaces?: string) => {
    setConnecting(replaces ?? provider);
    start(async () => {
      const r = await startConnect(provider, replaces);
      if (!r.ok) {
        setConnecting(null);
        return void toast.error(r.error);
      }
      window.location.assign(r.data!.redirectUrl);
    });
  };
  const call = (fn: () => Promise<{ ok: boolean; error?: string }>, msg: string) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return void toast.error(r.error);
      toast.success(msg);
      router.refresh();
    });

  const linked = (p: string) => connections.some((c) => c.provider === p && c.status !== "PENDING");
  const missing = (["META_ADS", "GOOGLE_ADS"] as const).filter((p) => !linked(p));
  const connectCards = canManage && missing.length > 0 && (
    <div className={cn("grid gap-4", missing.length > 1 && "md:grid-cols-2")}>
      {missing.map((p) => (
        <Panel key={p} className="flex flex-wrap items-center gap-4 p-5">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-lg" style={{ background: providerColor[p] + "1f", color: providerColor[p] }}>
            <Plug className="size-5" aria-hidden />
          </span>
          <div className="min-w-0 flex-1 basis-56">
            <h2 className="font-display text-base font-semibold">{t(`provider.${p}`)}</h2>
            <p className="mt-0.5 text-[13px] text-mute">{t(p === "META_ADS" ? "integrations.metaHint" : "integrations.googleHint")}</p>
          </div>
          <Button variant={missing.length > 1 ? "primary" : "secondary"} className="max-sm:w-full" onClick={() => connect(p)} loading={connecting === p}>
            {t(p === "META_ADS" ? "integrations.connectMeta" : "integrations.connectGoogle")}
          </Button>
        </Panel>
      ))}
    </div>
  );

  return (
    <div className="space-y-6">
      {mode === "sandbox" && (
        <div className="flex items-start gap-3 rounded-lg border border-amber/30 bg-amber-soft px-4 py-3 text-[13px] text-amber">
          <FlaskConical className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{t("integrations.sandbox")}</span>
        </div>
      )}
      {!workerAlive && canManage && (
        <div className="flex items-start gap-3 rounded-lg border border-line bg-card px-4 py-3 text-[13px] text-ink-2">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber" />
          <span>{t("integrations.workerOffline")}</span>
        </div>
      )}

      {connections.length === 0 && connectCards}
      <section>
        {(connections.length > 0 || !canManage) && <h2 className="mb-3 font-display text-lg font-semibold">{t("integrations.connections")}</h2>}
        {connections.length === 0 ? (
          !canManage && <Panel><EmptyState icon={<Plug className="size-6" />} title={t("integrations.none")} /></Panel>
        ) : (
          <div className="space-y-4">
            {connections.map((c) => (
              <ConnectionCard key={c.id} c={c} highlight={c.id === justConnected} canManage={canManage} pending={pending}
                onReconnect={() => connect(c.provider, c.id)}
                onAdd={() => connect(c.provider)}
                onDisconnect={() => setConfirm(c)}
                onCheck={() => call(() => checkConnection(c.id), t("integrations.syncQueued"))}
                onRemove={() => call(() => removePending(c.id), t("common.saved"))}
                reconnecting={connecting === c.id}
              />
            ))}
          </div>
        )}
      </section>

      {canManage && <SheetPanel sheet={sheet} />}
      {connections.length > 0 && connectCards}

      <Panel className="overflow-hidden">
        <PanelHeader title={t("integrations.jobs")} action={active ? <Loader2 className="size-4 animate-spin text-azure" /> : null} />
        <div className="overflow-x-auto" tabIndex={0}>
          <table className="w-full min-w-[820px] text-[13px]">
            <tbody>
              <AnimatePresence initial={false}>
                {jobs.map((j) => (
                  <motion.tr key={j.id} layout initial={{ opacity: 0, backgroundColor: "#ddf3a3" }} animate={{ opacity: 1, backgroundColor: "rgba(0,0,0,0)" }} transition={{ duration: 0.8 }} className="border-t border-line/70">
                    <td className="px-5 py-2.5"><span className="font-medium">{t(`integrations.kind.${j.kind}` as DictKey)}</span> <span className="text-xs text-mute">· {t(`trigger.${j.trigger}` as DictKey)}</span></td>
                    <td className="px-3 py-2.5">{j.provider ? <ProviderTag provider={j.provider} /> : null}<span className="block truncate text-xs text-mute">{j.account}</span></td>
                    <td className="px-3 py-2.5"><Badge tone={jobTone[j.status] ?? "neutral"} dot>{j.status === "RUNNING" && <Loader2 className="size-3 animate-spin" />}{t(`integrations.job.${j.status}` as DictKey)}</Badge></td>
                    <td className="num px-3 py-2.5 text-right text-ink-2">{j.status === "SUCCESS" || j.status === "PARTIAL" ? t("integrations.rowCount", { n: j.rows }) : ""}</td>
                    <td className="max-w-[280px] truncate px-3 py-2.5 text-xs text-red" title={j.error ?? ""}>{j.error ? `${j.errorClass ?? ""} · ${j.error}` : ""}</td>
                    <td className="whitespace-nowrap px-5 py-2.5 text-right text-xs text-mute" title={fmtDateTime(j.createdAt, t.locale)}><RelTime at={j.finishedAt ?? j.createdAt} /></td>
                  </motion.tr>
                ))}
              </AnimatePresence>
            </tbody>
          </table>
        </div>
      </Panel>

      <Dialog open={!!confirm} onOpenChange={(v) => !v && setConfirm(null)} title={`${t("integrations.disconnect")} ${confirm ? t(`provider.${confirm.provider}`) : ""}`} description={t("integrations.disconnectConfirm")}>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirm(null)}>{t("common.cancel")}</Button>
          <Button variant="danger" loading={pending} onClick={() => { const c = confirm!; setConfirm(null); call(() => disconnect(c.id), t("integrations.disconnected")); }}>
            {t("integrations.disconnect")}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}

/** Everything Meta needs before it hands out leads. The secret is typed into Composio only, never here. */
const LEAD_SCOPES = "ads_read,ads_management,business_management,leads_retrieval,pages_show_list,pages_read_engagement,pages_manage_ads";

function LeadAccessSteps() {
  const t = useT();
  const out = "font-medium underline underline-offset-4";
  return (
    <details className="group">
      <summary className="w-fit cursor-pointer font-medium underline underline-offset-4">{t("integrations.steps")}</summary>
      <ol className="mt-3 list-decimal space-y-3 pl-5 text-ink-2">
        <li>{t("integrations.step1")} <a href="https://developers.facebook.com/apps/" target="_blank" rel="noreferrer" className={out}>developers.facebook.com</a></li>
        <li>{t("integrations.step2")} <a href="https://dashboard.composio.dev/" target="_blank" rel="noreferrer" className={out}>dashboard.composio.dev</a></li>
        <li>
          {t("integrations.step3")}
          <span className="mt-2 flex flex-wrap items-center gap-2">
            <code className="min-w-0 break-all rounded-md bg-white px-2.5 py-1.5 text-xs text-ink">{LEAD_SCOPES}</code>
            <Button size="sm" onClick={async () => { await navigator.clipboard.writeText(LEAD_SCOPES); toast.success(t("integrations.copied")); }}>{t("integrations.copy")}</Button>
          </span>
        </li>
        <li>{t("integrations.step4")}</li>
        <li>{t("integrations.step5")}</li>
      </ol>
    </details>
  );
}

function ConnectionCard({ c, highlight, canManage, pending, onReconnect, onAdd, onDisconnect, onCheck, onRemove, reconnecting }: { c: Conn; highlight: boolean; canManage: boolean; pending: boolean; onReconnect: () => void; onAdd: () => void; onDisconnect: () => void; onCheck: () => void; onRemove: () => void; reconnecting: boolean }) {
  const t = useT();
  const router = useRouter();
  const [sel, setSel] = useState<Set<string>>(new Set(c.accounts.filter((a) => a.selected).map((a) => a.id)));
  const [busy, start] = useTransition();
  const dirty = c.accounts.some((a) => a.selected !== sel.has(a.id));
  const needsReauth = c.status === "REAUTH_REQUIRED" || c.status === "ERROR";

  return (
    <Panel className={cn("overflow-hidden transition-shadow", highlight && "ring-2 ring-azure/60")}>
      <div className="flex flex-wrap items-center gap-3 px-5 py-4">
        <ProviderTag provider={c.provider} className="!text-[15px] !font-medium !text-ink" />
        {c.label && <span className="text-[13px] text-mute">{c.label}</span>}
        <Badge tone={connTone[c.status] ?? "neutral"} dot>{t(`integrations.status.${c.status}` as DictKey)}</Badge>
        <span className="ml-auto text-xs text-mute">{t("integrations.lastSync")}: {c.lastSyncAt ? <RelTime at={c.lastSyncAt} /> : t("common.neverSynced")}</span>
        {canManage && (
          <div className="flex items-center gap-1">
            {needsReauth && <Button size="sm" variant="lime" onClick={onReconnect} loading={reconnecting}>{t("integrations.reconnect")}</Button>}
            <Menu>
              <MenuTrigger asChild><Button size="iconSm" variant="ghost" aria-label={t("common.actions")}><MoreHorizontal className="size-4" /></Button></MenuTrigger>
              <MenuContent>
                <MenuItem onSelect={onCheck}><CheckCircle2 className="size-4" />{t("integrations.kind.HEALTH")}</MenuItem>
                <MenuItem onSelect={onReconnect}><RefreshCw className="size-4" />{t("integrations.reconnect")}</MenuItem>
                <MenuItem onSelect={onAdd}><Plug className="size-4" />{t("integrations.addLogin")}</MenuItem>
                <MenuSeparator />
                {c.status === "PENDING" ? (
                  <MenuItem onSelect={onRemove} className="text-red">{t("common.delete")}</MenuItem>
                ) : (
                  <MenuItem onSelect={onDisconnect} className="text-red">{t("integrations.disconnect")}</MenuItem>
                )}
              </MenuContent>
            </Menu>
          </div>
        )}
      </div>
      {c.lastError && needsReauth && <p className="border-t border-line bg-red-soft/50 px-5 py-2 text-xs text-red">{c.lastError}</p>}
      {c.leadsBlocked && c.status === "ACTIVE" && (
        <div className="flex items-start gap-2 border-t border-line bg-amber-soft px-5 py-4 text-[13px] text-amber">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <div className="min-w-0 space-y-3">
            <p>{t("integrations.leadsBlocked")}</p>
            <p className="flex flex-wrap gap-x-5 gap-y-2">
              <Link href="/leads?import=1" className="font-medium underline underline-offset-4">{t("integrations.leadsImport")}</Link>
              {canManage && <a href="#sheet" className="font-medium underline underline-offset-4">{t("sheet.connect")}</a>}
            </p>
            {canManage && <LeadAccessSteps />}
          </div>
        </div>
      )}
      {c.accounts.length === 0 && c.status === "ACTIVE" && <p className="border-t border-line px-5 py-3 text-[13px] text-mute">{t("integrations.noAccounts")}</p>}
      {c.accounts.length > 0 && (
        <div className="border-t border-line">
          <p className="px-5 pt-3 text-xs text-mute">{t("integrations.selectHint")}</p>
          <ul className="px-3 py-2">
            {c.accounts.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-2 py-2 hover:bg-paper/60">
                <Checkbox label={a.name} checked={sel.has(a.id)} onChange={(v) => setSel((s) => { const n = new Set(s); if (v) n.add(a.id); else n.delete(a.id); return n; })} className={!canManage ? "pointer-events-none" : ""} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium">{a.name}</p>
                  <p className="num text-xs text-mute">{a.externalId}{a.currency ? ` · ${a.currency}` : ""}</p>
                  {a.spent != null && <p className={cn("text-xs", a.spent > 0 ? "text-ink-2" : "text-amber")}>{a.spent > 0 ? t("integrations.spent", { amount: fmtMoney(a.spent, a.currency ?? "USD", t.locale) }) : t("integrations.emptyAccount")}</p>}
                </div>
                {a.paused && <Badge>{t("integrations.status.PAUSED")}</Badge>}
                <span className="hidden w-32 text-right text-xs text-mute sm:block">{a.lastSyncAt ? <RelTime at={a.lastSyncAt} /> : "—"}</span>
                {canManage && a.selected && (
                  <div className="flex gap-1 max-sm:w-full max-sm:pl-5">
                    <Button size="sm" variant="ghost" disabled={busy || pending || c.status !== "ACTIVE" || a.paused}
                      onClick={() => start(async () => { const r = await syncNow(a.id); if (!r.ok) toast.error(r.error); else toast.success(t("integrations.syncQueued")); router.refresh(); })}>
                      <RefreshCw className="size-3.5" />{t("integrations.syncNow")}
                    </Button>
                    <Button size="sm" variant="ghost" disabled={busy}
                      onClick={() => start(async () => { await setAccountPaused(a.id, !a.paused); router.refresh(); })}>
                      {a.paused ? t("integrations.resume") : t("integrations.pause")}
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          <AnimatePresence>
            {canManage && dirty && (
              <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden border-t border-line bg-paper/60">
                <div className="flex justify-end gap-2 px-5 py-3">
                  <Button size="sm" variant="ghost" onClick={() => setSel(new Set(c.accounts.filter((a) => a.selected).map((a) => a.id)))}>{t("common.reset")}</Button>
                  <Button size="sm" variant="primary" loading={busy}
                    onClick={() => start(async () => { const r = await saveAccountSelection(c.id, [...sel]); if (!r.ok) return void toast.error(r.error); toast.success(t("integrations.accountsSaved")); router.refresh(); })}>
                    {t("common.save")}
                  </Button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
    </Panel>
  );
}
