import { redirect } from "next/navigation";
import { LoginForm } from "@/components/app/auth-forms";
import { getSession } from "@/lib/auth/session";
import { getT } from "@/lib/i18n/server";
import { dbProblem, hasAnyUser } from "@/server/auth-actions";
import { DbDown } from "@/components/app/db-down";

export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const problem = await dbProblem();
  if (problem) {
    // The reason is for whoever runs the server; visitors of the live site get the error page instead.
    if (process.env.NODE_ENV === "production") throw new Error(`Database unavailable: ${problem}`);
    return <DbDown reason={problem} />;
  }
  if (await getSession()) redirect("/overview");
  if (!(await hasAnyUser())) redirect("/setup");
  const t = await getT();
  const { next } = await searchParams;
  return (
    <>
      <h1 className="text-[32px] font-bold leading-tight tracking-[-0.035em]">{t("auth.welcome")}</h1>
      <p className="mb-8 mt-2 text-[15px] text-mute">{t("auth.lead")}</p>
      <LoginForm next={next} />
    </>
  );
}
