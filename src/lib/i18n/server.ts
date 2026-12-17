import "server-only";
import { cookies, headers } from "next/headers";
import { cache } from "react";
import { translate, type DictKey, type Locale, locales } from "./dict";

export const LOCALE_COOKIE = "ea_locale";

export const getLocale = cache(async (): Promise<Locale> => {
  const c = (await cookies()).get(LOCALE_COOKIE)?.value;
  if (c && (locales as readonly string[]).includes(c)) return c as Locale;
  const al = (await headers()).get("accept-language") ?? "";
  return al.toLowerCase().startsWith("fr") ? "fr" : "en";
});

export async function getT() {
  const locale = await getLocale();
  return Object.assign((key: DictKey, vars?: Record<string, string | number>) => translate(locale, key, vars), {
    locale,
  });
}
