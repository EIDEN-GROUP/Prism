"use client";
import { Badge, type Tone } from "@/components/ui/badge";
import { useT } from "@/lib/i18n/client";
import type { DictKey } from "@/lib/i18n/dict";
import { providerColor } from "@/lib/providers";

export const statusTone: Record<string, Tone> = {
  NEW: "azure",
  CONTACTING: "violet",
  QUALIFIED: "amber",
  APPOINTMENT: "cyan",
  WON: "lime",
  DISQUALIFIED: "neutral",
  LOST: "red",
};
export function StatusBadge({ status }: { status: string }) {
  const t = useT();
  return (
    <Badge tone={statusTone[status] ?? "neutral"} dot>
      {t(`status.${status}` as DictKey)}
    </Badge>
  );
}

/** On leads Prism can't match to the connected ads. */
export function UnverifiedBadge() {
  const t = useT();
  return <Badge tone="amber" className="h-[18px] shrink-0 px-1.5 text-[11px]" title={t("leads.unverifiedHint")}>{t("leads.unverified")}</Badge>;
}

export function ProviderTag({ provider, className }: { provider: string; className?: string }) {
  const t = useT();
  return (
    <span className={"inline-flex items-center gap-1.5 whitespace-nowrap text-[13px] text-ink-2 " + (className ?? "")}>
      <span className="size-2 rounded-[3px]" style={{ background: providerColor[provider] ?? "#4d5c70" }} aria-hidden />
      {t(`provider.${provider}` as DictKey)}
    </span>
  );
}

export const priorityTone: Record<string, Tone> = { LOW: "neutral", NORMAL: "neutral", HIGH: "amber", URGENT: "red" };
