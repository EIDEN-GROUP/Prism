"use client";
import { RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";
import { Logo } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n/client";
import { nextRetryDelay } from "@/lib/retry-delay";

/** Automatic tries on this page. Kept outside React: a failed try mounts this screen again. */
let tries: number[] = [];

/** Shown when a page can't load, mostly a short database hiccup. Tries again by itself, then asks. */
export function LoadError({ error, retry, full }: { error: unknown; retry: () => void; full?: boolean }) {
  const t = useT();
  const [waiting, setWaiting] = useState(true);
  useEffect(() => {
    tries = tries.filter((at) => Date.now() - at < 60_000);
    const delay = nextRetryDelay(tries.length);
    const timer = setTimeout(() => {
      if (delay == null) return setWaiting(false);
      tries.push(Date.now());
      retry();
    }, delay ?? 0);
    return () => clearTimeout(timer);
    // `retry` is new on every render; a new error is what starts a new wait.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [error]);
  const digest = error instanceof Error && "digest" in error ? String(error.digest) : null;

  return (
    <main className={full ? "flex min-h-dvh flex-col items-center justify-center px-6 py-12 text-center" : "flex min-h-[60dvh] flex-col items-center justify-center px-2 text-center"}>
      {full && <Logo className="mb-10" />}
      <h1 className="text-balance font-display text-[28px] font-bold leading-tight tracking-[-0.03em] sm:text-[34px]">{t("loadError.title")}</h1>
      <p className="mt-3 min-h-12 max-w-sm text-[15px] text-mute" role="status">{t(waiting ? "loadError.retrying" : "loadError.stuck")}</p>
      <Button className="mt-6" variant="primary" onClick={() => { setWaiting(true); retry(); }}><RotateCcw className="size-4" aria-hidden />{t("loadError.retry")}</Button>
      {digest && !waiting && <p className="num mt-8 text-xs text-mute">{t("loadError.ref", { code: digest })}</p>}
    </main>
  );
}
