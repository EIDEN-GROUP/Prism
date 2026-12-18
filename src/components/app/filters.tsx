"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { Select } from "@/components/ui/field";
import { useT } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";

export function useParamSetter() {
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const [pending, start] = useTransition();
  const set = (patch: Record<string, string | null>, opts?: { resetPage?: boolean }) => {
    const p = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v == null || v === "") p.delete(k);
      else p.set(k, v);
    }
    if (opts?.resetPage !== false) p.delete("page");
    start(() => router.push(`${path}?${p.toString()}`, { scroll: false }));
  };
  return { set, sp, pending };
}

export function RangeFilter({ showPlatform = true }: { showPlatform?: boolean }) {
  const t = useT();
  const { set, sp, pending } = useParamSetter();
  return (
    <div className={cn("flex flex-wrap items-center gap-2 transition-opacity", pending && "opacity-60")}>
      <Select aria-label={t("common.dateRange")} className="w-40 max-sm:w-auto max-sm:pl-2.5 max-sm:pr-8 max-sm:text-[13px]" value={sp.get("range") ?? "30"} onChange={(e) => set({ range: e.target.value })}>
        <option value="7">{t("common.last7")}</option>
        <option value="30">{t("common.last30")}</option>
        <option value="90">{t("common.last90")}</option>
        <option value="month">{t("common.thisMonth")}</option>
      </Select>
      {showPlatform && (
        <Select aria-label={t("common.platform")} className="w-52 max-sm:w-auto max-sm:pl-2.5 max-sm:pr-8 max-sm:text-[13px]" value={sp.get("platform") ?? "ALL"} onChange={(e) => set({ platform: e.target.value === "ALL" ? null : e.target.value })}>
          <option value="ALL">{t("common.allPlatforms")}</option>
          <option value="META_ADS">{t("provider.META_ADS")}</option>
          <option value="GOOGLE_ADS">{t("provider.GOOGLE_ADS")}</option>
        </Select>
      )}
    </div>
  );
}
