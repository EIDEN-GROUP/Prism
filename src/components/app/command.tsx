"use client";
import * as D from "@radix-ui/react-dialog";
import { CornerDownLeft, Loader2, Megaphone, Search, UserRound } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useT } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";
import { quickSearch } from "@/server/shell-actions";
import { icons, type NavItem } from "./nav";

type Hit = { href: string; name: string; hint: string | null; kind: "lead" | "campaign" };

export function Command({ items }: { items: NavItem[] }) {
  const t = useT();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ q: string; hits: Hit[] }>({ q: "", hits: [] });
  const [at, setAt] = useState(0);
  const term = q.trim();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (term.length < 2) return;
    let live = true;
    const id = setTimeout(async () => {
      const r = await quickSearch(term).catch(() => null);
      if (live) setFound({ q: term, hits: (r?.ok && r.data) || [] });
    }, 180);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [term]);

  const loading = term.length >= 2 && found.q !== term;
  const rows = [
    ...items.filter((i) => t(i.key).toLowerCase().includes(term.toLowerCase())).map((i) => ({ href: i.href, name: t(i.key), hint: null, Icon: icons[i.icon] })),
    ...(term.length >= 2 ? found.hits.map((h) => ({ ...h, Icon: h.kind === "lead" ? UserRound : Megaphone })) : []),
    ...(term ? [{ href: `/leads?q=${encodeURIComponent(term)}`, name: t("command.searchLeads", { q: term }), hint: null, Icon: Search }] : []),
  ];
  const active = Math.min(at, rows.length - 1);
  const go = (href: string) => {
    setOpen(false);
    setQ("");
    router.push(href);
  };

  return (
    <D.Root open={open} onOpenChange={setOpen}>
      <D.Trigger className="flex size-11 items-center justify-center rounded-full text-ink ring-1 ring-line-2/70 transition-colors hover:bg-white" aria-label={t("common.search")} title={`${t("common.search")} (⌘K)`}>
        <Search className="size-[18px]" />
      </D.Trigger>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-ink/30 backdrop-blur-[3px] transition-opacity duration-200 starting:opacity-0" />
        <D.Content
          aria-describedby={undefined}
          className="fixed left-1/2 top-[14vh] z-50 w-[calc(100%-1.5rem)] max-w-xl -translate-x-1/2 overflow-hidden rounded-xl bg-card shadow-pop transition-[opacity,scale] duration-200 focus:outline-none starting:scale-95 starting:opacity-0"
        >
          <D.Title className="sr-only">{t("common.search")}</D.Title>
          <div className="flex items-center gap-3 border-b border-line px-5">
            {loading ? <Loader2 className="size-[18px] animate-spin text-azure" /> : <Search className="size-[18px] text-mute" />}
            <input
              autoFocus
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setAt(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  setAt((active + (e.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length);
                } else if (e.key === "Enter" && rows[active]) go(rows[active].href);
              }}
              role="combobox"
              aria-expanded
              aria-controls="command-list"
              aria-activedescendant={rows[active] ? `command-${active}` : undefined}
              aria-label={t("common.search")}
              placeholder={t("nav.search")}
              className="h-16 min-w-0 flex-1 bg-transparent text-base placeholder:text-mute focus:outline-none"
            />
            <kbd className="rounded-sm bg-paper-2 px-2 py-0.5 text-[11px] text-mute">esc</kbd>
          </div>
          <ul id="command-list" role="listbox" aria-label={t("common.search")} className="scrollbar-thin max-h-[50vh] overflow-y-auto p-2">
            {rows.map(({ href, name, hint, Icon }, i) => (
              <li
                key={href}
                id={`command-${i}`}
                role="option"
                aria-selected={i === active}
                onMouseMove={() => setAt(i)}
                onClick={() => go(href)}
                className={cn("flex h-12 cursor-pointer items-center gap-3 rounded-md px-3", i === active && "bg-azure-soft")}
              >
                <Icon className={cn("size-4 shrink-0", i === active ? "text-azure" : "text-mute")} />
                <span className="truncate text-sm font-medium">{name}</span>
                {hint && <span className="truncate text-[13px] text-mute">{hint}</span>}
                {i === active && <CornerDownLeft className="ml-auto size-4 shrink-0 text-azure" />}
              </li>
            ))}
          </ul>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
