"use client";
import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { useT } from "@/lib/i18n/client";
import { createLead } from "@/server/lead-actions";

export function NewLeadButton({ members }: { members: { id: string; name: string }[] }) {
  const t = useT();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  return (
    <>
      <Button variant="primary" onClick={() => setOpen(true)}>
        <Plus className="size-4" /> {t("leads.new")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen} title={t("leads.new")} side="right">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const fd = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
            setError(null);
            start(async () => {
              const r = await createLead(fd as { fullName: string });
              if (!r.ok) return setError(r.error);
              setOpen(false);
              if (r.data?.duplicate) toast.message(t("leads.duplicateFound"));
              else toast.success(t("leads.created"));
              router.push(`/leads/${r.data!.id}`);
            });
          }}
        >
          <Field label={t("leads.name")}><Input name="fullName" required minLength={2} autoFocus /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("leads.phone")}><Input name="phone" type="tel" inputMode="tel" placeholder="+212 6…" /></Field>
            <Field label={t("leads.email")}><Input name="email" type="email" /></Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("leads.city")}><Input name="city" /></Field>
            <Field label={t("leads.interest")}><Input name="productInterest" /></Field>
          </div>
          {members.length > 0 && (
            <Field label={t("common.owner")}>
              <Select name="ownerId" defaultValue="">
                <option value="">{t("settings.autoAssign.ROUND_ROBIN")}</option>
                {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </Select>
            </Field>
          )}
          <Field label={t("common.notes")}><Textarea name="note" placeholder={t("lead.notePlaceholder")} /></Field>
          {error && <p role="alert" className="rounded-md bg-red-soft px-3 py-2 text-[13px] text-red">{error}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>{t("common.cancel")}</Button>
            <Button type="submit" variant="primary" loading={pending}>{t("leads.new")}</Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
