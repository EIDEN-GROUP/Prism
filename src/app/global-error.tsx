"use client";
import { LoadError } from "@/components/app/load-error";
import { I18nProvider } from "@/lib/i18n/client";
import "./globals.css";

/** Last resort: the root layout itself failed, so this replaces the whole document. */
export default function GlobalError(p: { error: unknown; retry: () => void }) {
  const locale = typeof document !== "undefined" && document.cookie.includes("ea_locale=fr") ? "fr" : "en";
  return (
    <html lang={locale}>
      <body>
        <title>Prism</title>
        <I18nProvider locale={locale}><LoadError {...p} full /></I18nProvider>
      </body>
    </html>
  );
}
