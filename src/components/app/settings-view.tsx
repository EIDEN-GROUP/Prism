"use client";
import { motion } from "framer-motion";
import { Trash2, UserPlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/field";
import { Avatar } from "@/components/ui/misc";
import { Panel, PanelHeader } from "@/components/ui/panel";
import { fmtDateTime } from "@/lib/format";
import { useT } from "@/lib/i18n/client";
import type { DictKey } from "@/lib/i18n/dict";
import { cn } from "@/lib/utils";
import { addCustomField, addMember, addTeam, changePassword, deleteCustomField, setMemberPassword, updateMember, updateSettings, updateWorkspace } from "@/server/settings-actions";
import { useParamSetter } from "./filters";
import type { WorkspaceSettings } from "@/lib/db/schema";

type Member = { id: string; name: string; email: string; role: string; active: boolean; teamId: string | null; available: boolean };
type Log = { id: string; action: string; entityType: string | null; entityId: string | null; meta: Record<string, unknown>; ip: string | null; createdAt: Date; user: string | null };
const ROLES = ["OWNER", "ADMIN", "MANAGER", "AGENT", "ANALYST", "VIEWER"];

function useSave() {
  const t = useT();
  const router = useRouter();
  const [pending, start] = useTransition();
  const save = (fn: () => Promise<{ ok: boolean; error?: string }>, msg = t("common.saved"), after?: () => void) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return void toast.error(r.error);
      toast.success(msg);
      after?.();
      router.refresh();
    });
  return { save, pending };
}

export function SettingsView(props: {
  tab: string;
  admin: boolean;
  isOwner: boolean;
  me: { id: string; name: string; email: string };
  workspace: { name: string; timezone: string; currency: string; settings: WorkspaceSettings };
  members: Member[];
  teams: { id: string; name: string }[];
  fields: { id: string; key: string; label: string }[];
  logs: Log[];
}) {
  const t = useT();
  const { set } = useParamSetter();
  const tabs: [string, DictKey][] = [
    ...(props.admin
      ? ([
          ["workspace", "settings.workspace"],
          ["routing", "settings.routing"],
          ["members", "settings.members"],
          ["fields", "settings.fields"],
          ["privacy", "settings.privacy"],
          ["audit", "settings.audit"],
        ] as [string, DictKey][])
      : []),
    ["account", "settings.myAccount"],
  ];
  const tab = tabs.some(([k]) => k === props.tab) ? props.tab : tabs[0]![0];
  return (
    <div className="grid gap-6 lg:grid-cols-[200px_1fr]">
      <nav className="flex gap-1 overflow-x-auto lg:flex-col" aria-label={t("settings.title")}>
        {tabs.map(([k, label]) => (
          <button key={k} onClick={() => set({ tab: k })} className={cn("relative shrink-0 rounded-md px-3 py-2 text-left text-[13px]", tab === k ? "text-ink" : "text-mute hover:text-ink")}>
            {tab === k && <motion.span layoutId="settings-tab" className="absolute inset-0 rounded-md bg-card shadow-rest ring-1 ring-line" />}
            <span className="relative">{t(label)}</span>
          </button>
        ))}
      </nav>
      <div className="min-w-0">
        {tab === "workspace" && <WorkspaceForm w={props.workspace} />}
        {tab === "routing" && <RoutingForm s={props.workspace.settings} />}
        {tab === "members" && <Members members={props.members} teams={props.teams} me={props.me.id} isOwner={props.isOwner} />}
        {tab === "fields" && <Fields fields={props.fields} />}
        {tab === "privacy" && <Privacy s={props.workspace.settings} />}
        {tab === "audit" && <Audit logs={props.logs} />}
        {tab === "account" && <Account me={props.me} />}
      </div>
    </div>
  );
}

function WorkspaceForm({ w }: { w: { name: string; timezone: string; currency: string } }) {
  const t = useT();
  const { save, pending } = useSave();
  return (
    <Panel>
      <PanelHeader title={t("settings.workspace")} />
      <form className="grid max-w-xl gap-4 px-5 pb-5" onSubmit={(e) => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>; save(() => updateWorkspace({ name: f.name!, timezone: f.timezone!, currency: f.currency! })); }}>
        <Field label={t("settings.name")}><Input name="name" defaultValue={w.name} required /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("settings.timezone")}><Input name="timezone" defaultValue={w.timezone} required /></Field>
          <Field label={t("settings.currency")}><Input name="currency" defaultValue={w.currency} maxLength={3} required /></Field>
        </div>
        <div><Button type="submit" variant="primary" loading={pending}>{t("common.save")}</Button></div>
      </form>
    </Panel>
  );
}

function RoutingForm({ s }: { s: WorkspaceSettings }) {
  const t = useT();
  const { save, pending } = useSave();
  return (
    <Panel>
      <PanelHeader title={t("settings.routing")} />
      <form
        className="grid max-w-xl gap-4 px-5 pb-5"
        onSubmit={(e) => {
          e.preventDefault();
          const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
          save(() => updateSettings({ slaMinutes: Number(f.slaMinutes), autoAssign: f.autoAssign as "OFF", backfillDays: Number(f.backfillDays), syncLeadsEveryMinutes: Number(f.syncLeadsEveryMinutes), syncMetricsEveryMinutes: Number(f.syncMetricsEveryMinutes) }));
        }}
      >
        <Field label={t("settings.autoAssign")}>
          <Select name="autoAssign" defaultValue={s.autoAssign}>
            <option value="ROUND_ROBIN">{t("settings.autoAssign.ROUND_ROBIN")}</option>
            <option value="OFF">{t("settings.autoAssign.OFF")}</option>
          </Select>
        </Field>
        <Field label={t("settings.sla")}><Input name="slaMinutes" type="number" min={1} max={10080} defaultValue={s.slaMinutes} required /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("settings.leadSync")}><Input name="syncLeadsEveryMinutes" type="number" min={2} max={1440} defaultValue={s.syncLeadsEveryMinutes} required /></Field>
          <Field label={t("settings.metricSync")}><Input name="syncMetricsEveryMinutes" type="number" min={30} max={1440} defaultValue={s.syncMetricsEveryMinutes} required /></Field>
        </div>
        <Field label={t("settings.backfill")}><Input name="backfillDays" type="number" min={7} max={365} defaultValue={s.backfillDays} required /></Field>
        <div><Button type="submit" variant="primary" loading={pending}>{t("common.save")}</Button></div>
      </form>
    </Panel>
  );
}

function Privacy({ s }: { s: WorkspaceSettings }) {
  const t = useT();
  const { save, pending } = useSave();
  return (
    <Panel>
      <PanelHeader title={t("settings.privacy")} />
      <form className="grid max-w-xl gap-4 px-5 pb-5" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); save(() => updateSettings({ retentionDays: Number(f.get("retentionDays")) })); }}>
        <Field label={t("settings.retention")} hint={t("settings.retentionHint")}><Input name="retentionDays" type="number" min={30} max={3650} defaultValue={s.retentionDays} required /></Field>
        <div><Button type="submit" variant="primary" loading={pending}>{t("common.save")}</Button></div>
      </form>
    </Panel>
  );
}

function Members({ members, teams, me, isOwner }: { members: Member[]; teams: { id: string; name: string }[]; me: string; isOwner: boolean }) {
  const t = useT();
  const { save, pending } = useSave();
  const [open, setOpen] = useState(false);
  const [teamName, setTeamName] = useState("");
  const [resetting, setResetting] = useState<Member | null>(null);
  return (
    <div className="space-y-6">
      <Panel className="overflow-hidden">
        <PanelHeader title={t("settings.members")} action={<Button variant="primary" size="sm" onClick={() => setOpen(true)}><UserPlus className="size-4" />{t("settings.invite")}</Button>} />
        <div className="overflow-x-auto" tabIndex={0}>
          <table className="w-full min-w-[760px] text-[13px]">
            <thead><tr className="border-y border-line bg-paper/60 text-left text-xs text-mute"><th className="px-5 py-2 font-medium">{t("team.member")}</th><th className="px-3 py-2 font-medium">{t("settings.role")}</th><th className="px-3 py-2 font-medium">{t("settings.team")}</th><th className="px-3 py-2 font-medium">{t("settings.available")}</th><th className="px-5 py-2" /></tr></thead>
            <tbody>
              {members.map((m) => {
                const self = m.id === me;
                const lockedOwner = m.role === "OWNER" && !isOwner;
                return (
                  <tr key={m.id} className={cn("border-b border-line/70 last:border-0", !m.active && "opacity-55")}>
                    <td className="px-5 py-2.5"><span className="flex items-center gap-2.5"><Avatar name={m.name} size={28} /><span><span className="block font-medium">{m.name}{self && <span className="ml-1.5 text-xs text-mute">(you)</span>}</span><span className="block text-xs text-mute">{m.email}</span></span></span></td>
                    <td className="px-3 py-2.5">
                      <Select className="w-40" value={m.role} disabled={self || lockedOwner || pending} onChange={(e) => save(() => updateMember(m.id, { role: e.target.value }))} aria-label={t("settings.role")}>
                        {ROLES.filter((r) => isOwner || r !== "OWNER" || m.role === "OWNER").map((r) => <option key={r} value={r}>{t(`role.${r}` as DictKey)}</option>)}
                      </Select>
                    </td>
                    <td className="px-3 py-2.5">
                      <Select className="w-44" value={m.teamId ?? ""} disabled={pending} onChange={(e) => save(() => updateMember(m.id, { teamId: e.target.value || null }))} aria-label={t("settings.team")}>
                        <option value="">—</option>
                        {teams.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                      </Select>
                    </td>
                    <td className="px-3 py-2.5">
                      {m.role === "AGENT" ? (
                        <input type="checkbox" className="size-4 accent-azure" checked={m.available} disabled={pending} onChange={(e) => save(() => updateMember(m.id, { available: e.target.checked }))} aria-label={t("settings.available")} />
                      ) : <span className="text-mute">—</span>}
                    </td>
                    <td className="px-5 py-2.5 text-right">
                      {!self && !lockedOwner && (
                        <>
                          <Button size="sm" variant="ghost" disabled={pending} onClick={() => setResetting(m)}>{t("settings.setPassword")}</Button>
                          <Button size="sm" variant="ghost" disabled={pending} onClick={() => save(() => updateMember(m.id, { active: !m.active }))}>{m.active ? t("settings.deactivate") : t("settings.activate")}</Button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>
      <Panel>
        <PanelHeader title={t("settings.teams")} />
        <div className="px-5 pb-5">
          <div className="mb-4 flex flex-wrap gap-2">{teams.map((x) => <Badge key={x.id}>{x.name}</Badge>)}</div>
          <form className="flex max-w-md gap-2" onSubmit={(e) => { e.preventDefault(); save(() => addTeam(teamName), t("common.saved"), () => setTeamName("")); }}>
            <Input value={teamName} onChange={(e) => setTeamName(e.target.value)} placeholder={t("settings.newTeam")} aria-label={t("settings.newTeam")} required />
            <Button type="submit" loading={pending}>{t("settings.addTeam")}</Button>
          </form>
        </div>
      </Panel>
      <Dialog open={!!resetting} onOpenChange={(v) => !v && setResetting(null)} title={`${t("settings.setPassword")}: ${resetting?.name ?? ""}`} description={t("settings.setPasswordHint")}>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); const pw = String(new FormData(e.currentTarget).get("password")); save(() => setMemberPassword(resetting!.id, pw), t("settings.passwordChanged"), () => setResetting(null)); }}>
          <Field label={t("settings.tempPassword")} hint={t("auth.weakPassword")}><Input name="password" type="text" required minLength={10} autoComplete="off" /></Field>
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setResetting(null)}>{t("common.cancel")}</Button><Button type="submit" variant="primary" loading={pending}>{t("settings.setPassword")}</Button></div>
        </form>
      </Dialog>
      <Dialog open={open} onOpenChange={setOpen} title={t("settings.invite")} description={t("settings.inviteHint")} side="right">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>; save(() => addMember({ name: f.name!, email: f.email!, role: f.role!, teamId: f.teamId, password: f.password! }), t("settings.memberAdded"), () => setOpen(false)); }}>
          <Field label={t("auth.yourName").replace(/^Your |^Votre /, "")}><Input name="name" required minLength={2} /></Field>
          <Field label={t("auth.email")}><Input name="email" type="email" required /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("settings.role")}><Select name="role" defaultValue="AGENT">{ROLES.filter((r) => isOwner || r !== "OWNER").map((r) => <option key={r} value={r}>{t(`role.${r}` as DictKey)}</option>)}</Select></Field>
            <Field label={t("settings.team")}><Select name="teamId" defaultValue=""><option value="">—</option>{teams.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></Field>
          </div>
          <Field label={t("settings.tempPassword")} hint={t("auth.weakPassword")}><Input name="password" type="text" required minLength={10} autoComplete="off" /></Field>
          <div className="flex justify-end gap-2 pt-2"><Button type="button" variant="ghost" onClick={() => setOpen(false)}>{t("common.cancel")}</Button><Button type="submit" variant="primary" loading={pending}>{t("settings.invite")}</Button></div>
        </form>
      </Dialog>
    </div>
  );
}

function Fields({ fields }: { fields: { id: string; key: string; label: string }[] }) {
  const t = useT();
  const { save, pending } = useSave();
  return (
    <Panel>
      <PanelHeader title={t("settings.fields")} />
      <div className="px-5 pb-5">
        <ul className="mb-4 divide-y divide-line/70">
          {fields.map((f) => (
            <li key={f.id} className="flex items-center justify-between py-2.5 text-[13px]">
              <span><span className="font-medium">{f.label}</span> <span className="num text-xs text-mute">{f.key}</span></span>
              <Button size="iconSm" variant="ghost" aria-label={t("common.delete")} onClick={() => save(() => deleteCustomField(f.id))}><Trash2 className="size-3.5" /></Button>
            </li>
          ))}
        </ul>
        <form className="grid max-w-xl gap-2 sm:grid-cols-[1fr_1fr_auto]" onSubmit={(e) => { e.preventDefault(); const form = e.currentTarget; const f = new FormData(form); save(() => addCustomField(String(f.get("key")), String(f.get("label"))), t("common.saved"), () => form.reset()); }}>
          <Input name="label" placeholder={t("settings.fieldLabel")} aria-label={t("settings.fieldLabel")} required />
          <Input name="key" placeholder={t("settings.fieldKey") + " (budget_range)"} aria-label={t("settings.fieldKey")} required pattern="[a-z][a-z0-9_]{1,39}" />
          <Button type="submit" loading={pending}>{t("settings.addField")}</Button>
        </form>
      </div>
    </Panel>
  );
}

function Audit({ logs }: { logs: Log[] }) {
  const t = useT();
  return (
    <Panel className="overflow-hidden">
      <PanelHeader title={t("settings.audit")} />
      <div className="overflow-x-auto" tabIndex={0}>
        <table className="w-full min-w-[720px] text-[13px]">
          <thead><tr className="border-y border-line bg-paper/60 text-left text-xs text-mute"><th className="px-5 py-2 font-medium">{t("settings.auditWhen")}</th><th className="px-3 py-2 font-medium">{t("settings.auditWho")}</th><th className="px-3 py-2 font-medium">{t("settings.auditAction")}</th><th className="px-5 py-2 font-medium">{t("settings.auditEntity")}</th></tr></thead>
          <tbody>
            {logs.map((l) => (
              <tr key={l.id} className="border-b border-line/70 last:border-0">
                <td className="whitespace-nowrap px-5 py-2 text-ink-2">{fmtDateTime(l.createdAt, t.locale)}</td>
                <td className="px-3 py-2">{l.user ?? "system"}{l.ip && <span className="ml-1.5 text-xs text-mute">{l.ip}</span>}</td>
                <td className="px-3 py-2"><code className="rounded bg-paper-2 px-1.5 py-0.5 text-xs">{l.action}</code></td>
                <td className="max-w-[280px] truncate px-5 py-2 text-xs text-mute" title={JSON.stringify(l.meta)}>{l.entityType}{l.entityId ? ` · ${l.entityId.slice(0, 8)}` : ""} {Object.keys(l.meta).length ? JSON.stringify(l.meta).slice(0, 80) : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

function Account({ me }: { me: { name: string; email: string } }) {
  const t = useT();
  const { save, pending } = useSave();
  return (
    <Panel>
      <PanelHeader title={t("settings.myAccount")} hint={`${me.name} · ${me.email}`} />
      <form className="grid max-w-md gap-4 px-5 pb-5" onSubmit={(e) => { e.preventDefault(); const form = e.currentTarget; const f = new FormData(form); save(() => changePassword(String(f.get("current")), String(f.get("next"))), t("settings.passwordChanged"), () => form.reset()); }}>
        <Field label={t("settings.currentPassword")}><Input name="current" type="password" autoComplete="current-password" required /></Field>
        <Field label={t("settings.newPassword")} hint={t("auth.weakPassword")}><Input name="next" type="password" autoComplete="new-password" minLength={10} required /></Field>
        <div><Button type="submit" variant="primary" loading={pending}>{t("settings.changePassword")}</Button></div>
      </form>
    </Panel>
  );
}
