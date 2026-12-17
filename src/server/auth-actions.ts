"use server";
import { count, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/lib/db";
import { memberships, teams, users, workspaces } from "@/lib/db/schema";
import { hashPassword, isStrongPassword, verifyPassword } from "@/lib/auth/password";
import { clientIp, createSession } from "@/lib/auth/session";
import { rateLimit } from "@/lib/ratelimit";
import { getT } from "@/lib/i18n/server";
import { safeNext } from "@/lib/utils";

export type FormState = { error?: string } | undefined;

export async function login(_: FormState, form: FormData): Promise<FormState> {
  const t = await getT();
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  const ip = (await clientIp()) ?? "unknown";
  if (!(await rateLimit(`login:ip:${ip}`, 30, 900)) || !(await rateLimit(`login:email:${email}`, 8, 900))) {
    return { error: t("auth.rateLimited") };
  }
  const [u] = await db.select().from(users).where(eq(users.email, email));
  // Always run a hash comparison to keep timing uniform for unknown emails.
  const ok = await verifyPassword(password, u?.passwordHash ?? "$2a$12$CwTycUXWue0Thq9StjUM0uJ8.Ix6o9rGfC3dvmCq3K7f4H5uQyT1W");
  if (!u || !ok || u.disabled) return { error: t("auth.invalid") };
  const [m] = await db
    .select()
    .from(memberships)
    .where(eq(memberships.userId, u.id))
    .orderBy(memberships.createdAt)
    .limit(1);
  if (!m || !m.active) return { error: t("auth.invalid") };
  await createSession(u.id, m.workspaceId);
  await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, u.id));
  redirect(safeNext(form.get("next")));
}

export async function hasAnyUser() {
  const [r] = await db.select({ n: count() }).from(users);
  return (r?.n ?? 0) > 0;
}

/** Explains a failed DB connection in plain words without exposing credentials. */
export async function dbProblem(): Promise<string | null> {
  try {
    await db.select({ n: count() }).from(users);
    return null;
  } catch (e) {
    const cause = (e as { cause?: { code?: string; message?: string } }).cause ?? (e as { code?: string; message?: string });
    const code = cause?.code ?? "";
    console.error("[db]", code, cause?.message);
    if (code === "ENOTFOUND") return "The database host name can't be found. Check the host in DATABASE_URL.";
    if (code === "ECONNREFUSED" || code === "ETIMEDOUT" || code === "EHOSTUNREACH" || code === "ENETUNREACH")
      return "The database server didn't answer. If you use db.<project>.supabase.co:5432, switch to the pooler connection string (IPv4).";
    if (code === "28P01") return "The database rejected the password. Reset it in Supabase and update DATABASE_URL.";
    if (code === "42P01") return "Connected, but the tables don't exist yet. Run npm run db:migrate.";
    if (code === "3D000") return "That database name doesn't exist on the server.";
    return `Database error${code ? ` (${code})` : ""}. See the server terminal for details.`;
  }
}

const setupSchema = z.object({
  workspace: z.string().trim().min(2).max(80),
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().email(),
  password: z.string(),
});

export async function setupWorkspace(_: FormState, form: FormData): Promise<FormState> {
  const t = await getT();
  if (await hasAnyUser()) redirect("/login");
  const parsed = setupSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: t("common.error") };
  if (!isStrongPassword(parsed.data.password)) return { error: t("auth.weakPassword") };
  const { workspace, name, email, password } = parsed.data;
  const slug = workspace.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "workspace";
  const ids = await db.transaction(async (tx) => {
    const [w] = await tx.insert(workspaces).values({ name: workspace, slug }).returning();
    const [u] = await tx.insert(users).values({ email, name, passwordHash: await hashPassword(password), locale: t.locale }).returning();
    await tx.insert(teams).values({ workspaceId: w!.id, name: "Sales" });
    await tx.insert(memberships).values({ workspaceId: w!.id, userId: u!.id, role: "OWNER", available: false });
    return { w: w!.id, u: u!.id };
  });
  await createSession(ids.u, ids.w);
  redirect("/integrations");
}
