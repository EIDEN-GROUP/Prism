import Link from "next/link";
import { LocaleSwitch } from "@/components/app/locale-switch";
import { FoldArt } from "@/components/brand/fold-art";
import { Logo } from "@/components/brand/logo";
import { getT } from "@/lib/i18n/server";

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  const t = await getT();
  return (
    <div className="relative isolate grid min-h-dvh overflow-hidden bg-azure p-3 lg:grid-cols-[minmax(0,560px)_1fr]">
      <FoldArt className="absolute -bottom-[18%] -right-[12%] -z-10 h-[135%] w-auto max-lg:opacity-40 lg:-right-[4%] xl:right-0" />
      <div className="flex animate-rise flex-col rounded-xl bg-card p-6 shadow-pop sm:p-10">
        <header className="flex items-center justify-between">
          <Link href="/" aria-label="Prism"><Logo /></Link>
          <LocaleSwitch className="-mr-3 text-ink-2 hover:bg-paper" />
        </header>
        <main className="m-auto w-full max-w-sm py-12">{children}</main>
      </div>
      <p className="max-w-md self-end justify-self-end p-10 text-right font-display text-[34px] font-bold leading-[1.12] tracking-[-0.03em] text-white [text-shadow:0_1px_24px_rgb(0_43_85/0.55)] max-lg:hidden">
        {t("land.h1a")}<br />{t("land.h1b")}
      </p>
    </div>
  );
}
