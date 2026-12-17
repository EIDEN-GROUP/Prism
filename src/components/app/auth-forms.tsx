"use client";
import { Eye, EyeOff } from "lucide-react";
import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { useT } from "@/lib/i18n/client";
import { login, setupWorkspace } from "@/server/auth-actions";

function ErrorNote({ msg }: { msg?: string }) {
  if (!msg) return null;
  return (
    <p role="alert" className="animate-[nudge_0.4s_var(--ease-prism)] rounded-md border border-red/20 bg-red-soft px-3 py-2 text-[13px] text-red">
      {msg}
    </p>
  );
}

function PasswordField({ label, hint, ...input }: { label: string; hint?: string; autoComplete: string; minLength?: number }) {
  const t = useT();
  const [shown, setShown] = useState(false);
  const [caps, setCaps] = useState(false);
  return (
    <Field label={label} hint={caps ? t("auth.caps") : hint}>
      <span className="relative block">
        <Input {...input} name="password" type={shown ? "text" : "password"} aria-label={label} required className="h-12 pr-12" onKeyUp={(e) => setCaps(e.getModifierState("CapsLock"))} onBlur={() => setCaps(false)} />
        <button type="button" onClick={() => setShown(!shown)} aria-label={t(shown ? "auth.hide" : "auth.show")} aria-pressed={shown} className="absolute right-1 top-1 flex size-10 items-center justify-center rounded-sm text-mute hover:text-ink">
          {shown ? <EyeOff className="size-[18px]" /> : <Eye className="size-[18px]" />}
        </button>
      </span>
    </Field>
  );
}

export function LoginForm({ next }: { next?: string }) {
  const t = useT();
  const [state, action, pending] = useActionState(login, undefined);
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="next" value={next ?? "/overview"} />
      <Field label={t("auth.email")}>
        <Input name="email" type="email" autoComplete="username" aria-label={t("auth.email")} required autoFocus className="h-12" />
      </Field>
      <PasswordField label={t("auth.password")} autoComplete="current-password" />
      <ErrorNote msg={state?.error} />
      <Button type="submit" variant="primary" size="lg" className="w-full" loading={pending}>
        {t("auth.submit")}
      </Button>
      <p className="text-[13px] text-mute">{t("auth.forgot")}</p>
    </form>
  );
}

export function SetupForm() {
  const t = useT();
  const [state, action, pending] = useActionState(setupWorkspace, undefined);
  return (
    <form action={action} className="space-y-4">
      <Field label={t("auth.workspaceName")}>
        <Input name="workspace" defaultValue="Eiden Academy" required minLength={2} />
      </Field>
      <Field label={t("auth.yourName")}>
        <Input name="name" autoComplete="name" required minLength={2} />
      </Field>
      <Field label={t("auth.email")}>
        <Input name="email" type="email" autoComplete="email" required />
      </Field>
      <PasswordField label={t("auth.password")} hint={t("auth.weakPassword")} autoComplete="new-password" minLength={10} />
      <ErrorNote msg={state?.error} />
      <Button type="submit" variant="primary" size="lg" className="w-full" loading={pending}>
        {t("auth.createWorkspace")}
      </Button>
    </form>
  );
}
