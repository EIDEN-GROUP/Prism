"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

const CHECK_MS = 8_000;
/** Overdue markers and "today" figures move with the clock, not with the data. */
const CLOCK_MS = 5 * 60_000;

/** Asks whether anything changed and reloads the page's data only then. Silent in a tab nobody is looking at. */
export function LiveUpdates() {
  const router = useRouter();
  useEffect(() => {
    let last: string | null = null;
    let refreshed = Date.now();
    let timer: ReturnType<typeof setTimeout>;
    let busy = false;
    let fails = 0;
    const check = async () => {
      if (busy || document.visibilityState !== "visible") return;
      clearTimeout(timer);
      busy = true;
      try {
        const r = await fetch("/api/pulse", { cache: "no-store" });
        if (!r.ok || r.redirected) throw new Error(String(r.status));
        const { v } = (await r.json()) as { v: string };
        fails = 0;
        if ((last !== null && v !== last) || Date.now() - refreshed > CLOCK_MS) {
          refreshed = Date.now();
          router.refresh();
        }
        last = v;
      } catch {
        fails++;
      } finally {
        busy = false;
        timer = setTimeout(check, CHECK_MS * Math.min(2 ** fails, 16));
      }
    };
    void check();
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      busy = true;
      document.removeEventListener("visibilitychange", check);
    };
  }, [router]);
  return null;
}
