import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
      <p className="font-display text-6xl font-extrabold tracking-tight text-azure">404</p>
      <p className="text-mute">This page doesn&apos;t exist, or you don&apos;t have access to it.</p>
      <Link href="/overview" className={buttonVariants({ variant: "primary" })}>Overview</Link>
    </main>
  );
}
