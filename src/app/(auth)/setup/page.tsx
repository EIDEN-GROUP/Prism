import { redirect } from "next/navigation";
import { SetupForm } from "@/components/app/auth-forms";
import { getT } from "@/lib/i18n/server";
import { dbProblem, hasAnyUser } from "@/server/auth-actions";
import { DbDown } from "@/components/app/db-down";

export const metadata = { title: "Set up" };

export default async function SetupPage() {
  const problem = await dbProblem();
  if (problem) {
    // The reason is for whoever runs the server; visitors of the live site get the error page instead.
    if (process.env.NODE_ENV === "production") throw new Error(`Database unavailable: ${problem}`);
    return <DbDown reason={problem} />;
  }
  if (await hasAnyUser()) redirect("/login");
  const t = await getT();
  return (
    <>
      <h1 className="text-[32px] font-bold leading-tight tracking-[-0.035em]">{t("auth.setupTitle")}</h1>
      <p className="mt-2 mb-6 text-[13px] text-mute">{t("auth.setupLead")}</p>
      <SetupForm />
    </>
  );
}
