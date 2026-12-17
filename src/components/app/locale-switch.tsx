"use client";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { useT } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";
import { setLocale } from "@/server/shell-actions";

export function LocaleSwitch({ className }: { className?: string }) {
  const t = useT();
  const router = useRouter();
  const [pending, start] = useTransition();
  const other = t.locale === "fr" ? "en" : "fr";
  return (
    <button type="button" lang={other} disabled={pending} onClick={() => start(async () => { await setLocale(other); router.refresh(); })} className={cn("h-11 rounded-md px-3 text-sm font-medium transition-colors disabled:opacity-60", className)}>
      {other === "fr" ? "Français" : "English"}
    </button>
  );
}
