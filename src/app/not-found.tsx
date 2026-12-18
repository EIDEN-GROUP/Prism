import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { getT } from "@/lib/i18n/server";

export default async function NotFound() {
  const t = await getT();
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
      <p className="font-display text-6xl font-extrabold tracking-tight text-azure">404</p>
      <p className="max-w-sm text-mute">{t("common.notFound")}</p>
      <Link href="/overview" className={buttonVariants({ variant: "primary" })}>{t("nav.overview")}</Link>
    </main>
  );
}
