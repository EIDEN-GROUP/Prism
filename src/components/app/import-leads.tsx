"use client";
import { FileUp } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { fmtNum } from "@/lib/format";
import { useT } from "@/lib/i18n/client";
import type { ImportRow } from "@/lib/leads/csv";
import { importLeads } from "@/server/import-actions";

const BATCH = 100;

export function ImportLeadsButton({ defaultOpen = false }: { defaultOpen?: boolean }) {
  const t = useT();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(defaultOpen);
  const [file, setFile] = useState<{ name: string; rows: ImportRow[]; skipped: number } | null>(null);
  const [done, setDone] = useState(0);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ created: number; existing: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const n = (v: number) => fmtNum(v, t.locale);

  const reset = () => { setFile(null); setResult(null); setError(null); setDone(0); };
  const pick = async (f: File | undefined) => {
    if (!f) return;
    reset();
    try {
      const { decodeFile, parseLeads } = await import("@/lib/leads/csv");
      const parsed = parseLeads(decodeFile(await f.arrayBuffer()));
      if (!parsed.rows.length) return setError(t("import.empty"));
      setFile({ name: f.name, ...parsed });
    } catch {
      setError(t("import.unreadable"));
    }
  };
  const send = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    const sum = { created: 0, existing: 0 };
    try {
      for (let i = 0; i < file.rows.length; i += BATCH) {
        const r = await importLeads(file.rows.slice(i, i + BATCH));
        if (!r.ok) return setError(r.error);
        sum.created += r.data!.created;
        sum.existing += r.data!.existing;
        setDone(Math.min(i + BATCH, file.rows.length));
      }
      setResult(sum);
    } catch {
      // Sending the same file again skips what is already in, so a dropped connection costs nothing.
      setError(t("import.interrupted"));
    } finally {
      setBusy(false);
      router.refresh();
    }
  };

  return (
    <>
      <Button onClick={() => setOpen(true)}><FileUp className="size-4" aria-hidden /> {t("import.button")}</Button>
      <Dialog open={open} onOpenChange={(v) => { if (busy) return; setOpen(v); if (!v) reset(); }} title={t("import.title")} description={t("import.lead")}>
        <input ref={input} type="file" accept=".csv,.tsv,.txt,text/csv" className="sr-only" tabIndex={-1} aria-label={t("import.choose")} onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
        {result ? (
          <div role="status">
            <p className="font-display text-2xl font-semibold tracking-tight">{t("import.added", { n: n(result.created) })}</p>
            {result.existing > 0 && <p className="mt-1 text-sm text-mute">{t("import.existing", { n: n(result.existing) })}</p>}
            <Button className="mt-6 w-full" variant="primary" onClick={() => { setOpen(false); reset(); }}>{t("import.done")}</Button>
          </div>
        ) : file ? (
          <div>
            <p className="truncate text-[13px] text-mute">{file.name}</p>
            <p className="mt-1 font-display text-2xl font-semibold tracking-tight">{t("import.found", { n: n(file.rows.length) })}</p>
            <ul className="mt-2 space-y-1 text-[13px] text-mute">
              {file.skipped > 0 && <li>{t("import.skipped", { n: n(file.skipped) })}</li>}
              {file.rows.some((r) => !r.createdAt) && <li>{t("import.noDate")}</li>}
              <li>{t("import.assign")}</li>
            </ul>
            {busy && <progress className="mt-5 h-2 w-full accent-azure" max={file.rows.length} value={done} aria-label={t("import.title")} />}
            <div className="mt-6 flex flex-wrap justify-end gap-2">
              <Button variant="ghost" disabled={busy} onClick={() => input.current?.click()}>{t("import.other")}</Button>
              <Button variant="primary" loading={busy} onClick={send}>{t("import.go", { n: n(file.rows.length) })}</Button>
            </div>
          </div>
        ) : (
          <div>
            <ol className="list-decimal space-y-1.5 pl-5 text-sm text-ink-2">
              <li>{t("import.s1")}</li>
              <li>{t("import.s2")}</li>
              <li>{t("import.s3")}</li>
            </ol>
            <Button className="mt-6 w-full" variant="primary" onClick={() => input.current?.click()}><FileUp className="size-4" aria-hidden />{t("import.choose")}</Button>
          </div>
        )}
        {error && <p role="alert" className="mt-4 rounded-md bg-red-soft px-3 py-2 text-[13px] text-red">{error}</p>}
      </Dialog>
    </>
  );
}
