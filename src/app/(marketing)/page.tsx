import { ArrowDown, ArrowUpRight, Plus } from "lucide-react";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { LocaleSwitch } from "@/components/app/locale-switch";
import { FoldArt } from "@/components/brand/fold-art";
import { Logo } from "@/components/brand/logo";
import { Roles } from "@/components/landing/roles";
import { Story } from "@/components/landing/story";
import { Arrivals, CallCard, Compare } from "@/components/landing/team";
import { buttonVariants } from "@/components/ui/button";
import { MotionConfig } from "@/components/ui/motion";
import { getT } from "@/lib/i18n/server";
import { cn } from "@/lib/utils";
import shotEn from "./overview-en.webp";
import shotFr from "./overview-fr.webp";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  const title = t("land.metaTitle");
  const description = t("land.metaDesc");
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: "/" },
    robots: { index: true, follow: true },
    openGraph: { title, description, url: "/", siteName: "Prism", type: "website", locale: t.locale === "fr" ? "fr_MA" : "en_GB", images: [{ url: "/og.png", width: 1200, height: 630, alt: "Prism by Eiden" }] },
    twitter: { card: "summary_large_image" },
  };
}

const wrap = "mx-auto w-full max-w-[1240px] px-5 sm:px-8";
const h2 = "text-balance text-[34px] font-bold leading-[1.05] tracking-[-0.035em] sm:text-[56px]";

export default async function Landing() {
  const t = await getT();
  const links = [["#how", "land.navHow"], ["#team", "land.navTeam"], ["#roles", "land.navRoles"], ["#questions", "land.navFaq"]] as const;
  return (
    <MotionConfig reducedMotion="user">
      <div className="overflow-x-clip bg-paper text-base">
        <a href="#main" className="sr-only z-50 rounded-md bg-white px-4 py-3 font-medium focus:not-sr-only focus:fixed focus:left-4 focus:top-4">{t("land.skip")}</a>

        <div className="relative isolate mx-2 mt-2 overflow-hidden rounded-xl bg-azure text-white sm:mx-3 sm:mt-3">
          <FoldArt className="absolute -right-[34%] -top-[4%] -z-10 h-[88%] w-auto max-lg:opacity-25 sm:-right-[8%] lg:right-[-20%] lg:top-[-9%] lg:h-[96%]" />
          <header className="p-3 sm:p-4">
            <div className="flex h-16 items-center justify-between rounded-[20px] bg-card pl-5 pr-2.5 text-ink shadow-pop">
              <Link href="/" aria-label="Prism"><Logo /></Link>
              <nav className="hidden gap-1 lg:flex" aria-label={t("nav.main")}>
                {links.map(([href, k]) => <a key={href} href={href} className="flex h-11 items-center rounded-md px-4 text-[15px] transition-colors hover:text-azure">{t(k)}</a>)}
              </nav>
              <div className="flex items-center gap-1">
                <LocaleSwitch className="text-ink-2 hover:bg-paper max-sm:hidden" />
                <Link href="/login" className={cn(buttonVariants({ variant: "primary" }), "h-11 px-5")}>{t("land.signIn")}</Link>
              </div>
            </div>
          </header>

          <div className={cn(wrap, "pb-[34vw] pt-[13vh] sm:pb-[30vw] lg:pb-[26vw] xl:pb-[330px]")}>
            <h1 className="text-[clamp(40px,6vw,88px)] font-extrabold leading-[0.96] tracking-[-0.05em] [text-shadow:0_2px_40px_rgb(0_43_85/0.45)]">
              <span className="block animate-rise [animation-delay:250ms]">{t("land.h1a")}</span>
              <span className="block animate-rise [animation-delay:360ms]">{t("land.h1b")}</span>
            </h1>
            <p className="mt-7 max-w-[52ch] animate-rise text-lg leading-relaxed text-white [animation-delay:480ms] [text-shadow:0_1px_18px_rgb(0_43_85/0.6)] sm:text-xl">{t("land.sub")}</p>
            <div className="mt-9 flex animate-rise flex-wrap gap-3 [animation-delay:580ms]">
              <a href="#how" className={cn(buttonVariants({ variant: "lime", size: "lg" }), "h-14 px-7 text-base")}>{t("land.follow")}<ArrowDown className="size-[18px]" /></a>
              <Link href="/login" className={cn(buttonVariants({ size: "lg" }), "h-14 border-0 bg-white px-7 text-base")}>{t("land.signIn")}</Link>
            </div>
          </div>
        </div>

        <main id="main">
          <figure className={cn(wrap, "relative -mt-[32vw] sm:-mt-[28vw] lg:-mt-[24vw] xl:-mt-[300px]")}>
            <div className="hero-shot animate-rise [animation-delay:700ms]">
              <Image src={t.locale === "fr" ? shotFr : shotEn} alt={t("land.shotAlt")} priority placeholder="blur" sizes="(min-width: 1240px) 1176px, 94vw" className="w-full rounded-[14px] shadow-[0_0_0_1px_rgb(10_37_64/0.08),0_50px_90px_-40px_rgb(0_43_85/0.6)] sm:rounded-xl" />
            </div>
            <figcaption className="mt-4 text-center text-sm text-mute">{t("land.shotNote")}</figcaption>
          </figure>

          <section id="how" className={cn(wrap, "scroll-mt-8 pt-28 sm:pt-40")}>
            <h2 className={cn(h2, "max-w-[17ch]")}>{t("land.storyTitle")}</h2>
            <p className="mb-12 mt-5 text-lg text-mute">{t("land.storyNote")}</p>
            <Story />
          </section>

          <section id="team" className={cn(wrap, "scroll-mt-8 py-20 sm:py-28")}>
            <h2 className={cn(h2, "max-w-[18ch]")}>{t("land.teamTitle")}</h2>
            <div className="mt-12 grid gap-4 lg:grid-cols-[1.35fr_1fr]">
              <article className="flex flex-col justify-between gap-10 rounded-xl bg-azure-soft p-6 sm:p-10">
                <div className="max-w-md"><h3 className="text-2xl font-bold sm:text-[30px] sm:leading-tight">{t("land.t1t")}</h3><p className="mt-3 text-ink-2">{t("land.t1b")}</p></div>
                <Arrivals />
              </article>
              <article className="flex flex-col justify-between gap-10 rounded-xl bg-azure p-6 text-white sm:p-10">
                <div><h3 className="text-2xl font-bold sm:text-[30px] sm:leading-tight">{t("land.t2t")}</h3><p className="mt-3 text-white/85">{t("land.t2b")}</p></div>
                <CallCard />
              </article>
              <article className="grid items-center gap-10 rounded-xl bg-card p-6 shadow-card sm:p-10 lg:col-span-2 lg:grid-cols-[1fr_1.7fr]">
                <div><h3 className="text-2xl font-bold sm:text-[30px] sm:leading-tight">{t("land.t3t")}</h3><p className="mt-3 text-ink-2">{t("land.t3b")}</p></div>
                <Compare />
              </article>
            </div>
          </section>

          <section id="roles" className="mx-2 scroll-mt-4 rounded-xl bg-ink text-white sm:mx-3">
            <div className={cn(wrap, "py-20 sm:py-28")}><Roles /></div>
          </section>

          <section className={cn(wrap, "grid gap-12 py-20 sm:py-32 lg:grid-cols-[1fr_1.1fr]")}>
            <h2 className={cn(h2, "self-start lg:sticky lg:top-[12vh]")}>{t("land.dataTitle")}</h2>
            <dl className="divide-y divide-line-2/70">
              {([1, 2, 3] as const).map((n) => (
                <div key={n} className="py-8 first:pt-0 last:pb-0"><dt className="font-display text-2xl font-semibold tracking-tight">{t(`land.d${n}t`)}</dt><dd className="mt-2.5 max-w-[52ch] text-lg leading-relaxed text-ink-2">{t(`land.d${n}b`)}</dd></div>
              ))}
            </dl>
          </section>

          <section id="questions" className={cn(wrap, "scroll-mt-8 pb-20 sm:pb-32")}>
            <h2 className={h2}>{t("land.faqTitle")}</h2>
            <div className="mt-10 border-t border-line-2/70">
              {([1, 2, 3, 4, 5] as const).map((n) => (
                <details key={n} name="questions" className="faq group border-b border-line-2/70">
                  <summary className="flex list-none items-center justify-between gap-6 py-6 font-display text-lg font-semibold sm:text-xl [&::-webkit-details-marker]:hidden">
                    {t(`land.q${n}`)}
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-card shadow-rest transition-[rotate,background-color] duration-300 group-open:rotate-45 group-open:bg-lime"><Plus className="size-[18px]" /></span>
                  </summary>
                  <p className="max-w-[68ch] pb-7 pr-14 text-lg leading-relaxed text-ink-2">{t(`land.a${n}`)}</p>
                </details>
              ))}
            </div>
          </section>

          <section className="relative isolate mx-2 overflow-hidden rounded-xl bg-lime sm:mx-3">
            {/* The mark's arrow on its own, rising out of the corner */}
            <svg viewBox="0 158 360 449" className="rise-arrow absolute -bottom-[6%] -right-[4%] -z-10 h-[112%] w-auto text-lime-dark" aria-hidden><polygon points="0,429 214,215 157,158 360,158 360,359 304,303 0,607" fill="currentColor" /></svg>
            <div className={cn(wrap, "py-24 sm:py-36")}>
              <h2 className="max-w-[13ch] text-balance text-[clamp(40px,7vw,88px)] font-extrabold leading-[0.98] tracking-[-0.05em]">{t("land.endTitle")}</h2>
              <p className="mt-6 max-w-[40ch] text-lg sm:text-xl">{t("land.endBody")}</p>
              <Link href="/login" className={cn(buttonVariants({ variant: "primary", size: "lg" }), "mt-9 h-14 px-8 text-base")}>{t("land.signIn")}<ArrowUpRight className="size-[18px]" /></Link>
            </div>
          </section>
        </main>

        <footer className={cn(wrap, "flex flex-wrap items-center justify-between gap-6 py-12")}>
          <div><Logo /><p className="mt-3 text-sm text-mute">{t("land.footer")}</p></div>
          <div className="flex items-center gap-2"><p className="text-sm text-mute">Prism by Eiden</p><LocaleSwitch className="hover:bg-card" /></div>
        </footer>
      </div>
    </MotionConfig>
  );
}
