"use client";
import { Copy, Sheet as SheetIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Panel } from "@/components/ui/panel";
import { fmtDateTime } from "@/lib/format";
import { useT } from "@/lib/i18n/client";
import { sheetScript } from "@/lib/leads/sheet-script";
import { connectSheet, disconnectSheet } from "@/server/import-actions";

export type Sheet = { connected: boolean; lastAt: string | null; url: string };

/** Leads that come in by themselves through a Google Sheet, for accounts whose leads Meta won't hand to Prism. */
export function SheetPanel({ sheet }: { sheet: Sheet }) {
  const t = useT();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [script, setScript] = useState<string | null>(null);
  const [ask, setAsk] = useState<"new" | "off" | null>(null);

  const connect = () =>
    start(async () => {
      const r = await connectSheet();
      setAsk(null);
      if (!r.ok) return void toast.error(r.error);
      setScript(sheetScript(sheet.url, r.data!.key));
      router.refresh();
    });
  const off = () =>
    start(async () => {
      const r = await disconnectSheet();
      setAsk(null);
      if (!r.ok) return void toast.error(r.error);
      router.refresh();
    });

  return (
    <Panel id="sheet" className="flex scroll-mt-24 flex-wrap items-center gap-4 p-5">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-green-soft text-green"><SheetIcon className="size-5" aria-hidden /></span>
      <div className="min-w-0 flex-1 basis-64">
        <h2 className="flex flex-wrap items-center gap-2 font-display text-base font-semibold">{t("sheet.title")}{sheet.connected && <Badge tone="green" dot>{t("sheet.on")}</Badge>}</h2>
        <p className="mt-0.5 text-[13px] text-mute">
          {!sheet.connected ? t("sheet.lead") : sheet.lastAt ? t("sheet.last", { when: fmtDateTime(new Date(sheet.lastAt), t.locale) }) : t("sheet.waiting")}
        </p>
      </div>
      {sheet.connected ? (
        <div className="flex gap-1">
          <Button variant="ghost" onClick={() => setAsk("new")}>{t("sheet.newKey")}</Button>
          <Button variant="ghost" className="text-red" onClick={() => setAsk("off")}>{t("sheet.off")}</Button>
        </div>
      ) : (
        <Button className="max-sm:w-full" loading={pending} onClick={connect}>{t("sheet.connect")}</Button>
      )}

      <Dialog open={!!ask} onOpenChange={(v) => !v && setAsk(null)} title={t(ask === "off" ? "sheet.off" : "sheet.newKey")} description={t(ask === "off" ? "sheet.offConfirm" : "sheet.newKeyConfirm")}>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setAsk(null)}>{t("common.cancel")}</Button>
          <Button variant={ask === "off" ? "danger" : "primary"} loading={pending} onClick={ask === "off" ? off : connect}>{t(ask === "off" ? "sheet.off" : "sheet.newKey")}</Button>
        </div>
      </Dialog>

      <Dialog open={!!script} onOpenChange={(v) => !v && setScript(null)} title={t("sheet.title")} side="right">
        <ol className="list-decimal space-y-4 pl-5 text-sm text-ink-2">
          <li>{t("sheet.s1")}</li>
          <li>
            {t("sheet.s2")}
            <pre tabIndex={0} aria-label={t("sheet.copy")} className="scrollbar-thin mt-2 max-h-48 overflow-auto rounded-md bg-paper p-3 font-mono text-[11px] leading-relaxed text-ink">{script}</pre>
            <Button className="mt-2" variant="primary" onClick={async () => { await navigator.clipboard.writeText(script!); toast.success(t("sheet.copied")); }}><Copy className="size-4" aria-hidden />{t("sheet.copy")}</Button>
          </li>
          <li>{t("sheet.s3")}</li>
          <li>{t("sheet.s4")}</li>
        </ol>
        <p className="mt-6 rounded-md bg-amber-soft px-3 py-2 text-[13px] text-amber">{t("sheet.once")}</p>
      </Dialog>
    </Panel>
  );
}
