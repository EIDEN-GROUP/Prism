import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { db } from "@/lib/db";
import { memberships, sessions, users, workspaces, type Role } from "@/lib/db/schema";
import { can, type Permission } from "./rbac";

export const SESSION_COOKIE = "ea_session";
const SESSION_DAYS = 14;

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/**
 * The last X-Forwarded-For entry is the one our own proxy added; earlier ones can be invented by the
 * visitor. Assumes exactly one proxy in front (Tailscale, Caddy, nginx).
 */
export async function clientIp() {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",").at(-1)?.trim() || h.get("x-real-ip") || null;
}

export async function createSession(userId: string, workspaceId: string) {
  const token = randomBytes(32).toString("base64url");
  const h = await headers();
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86400_000);
  await db.insert(sessions).values({
    id: sha(token),
    userId,
    workspaceId,
    expiresAt,
    ip: await clientIp(),
    userAgent: h.get("user-agent")?.slice(0, 300) ?? null,
  });
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await db.delete(sessions).where(eq(sessions.id, sha(token)));
  jar.delete(SESSION_COOKIE);
}

export type SessionContext = {
  sessionId: string;
  user: { id: string; email: string; name: string; locale: string };
  workspace: typeof workspaces.$inferSelect;
  role: Role;
  teamId: string | null;
};

export const getSession = cache(async (): Promise<SessionContext | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const id = sha(token);
  const rows = await db
    .select({ s: sessions, u: users, w: workspaces, m: memberships })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .innerJoin(workspaces, eq(workspaces.id, sessions.workspaceId))
    .innerJoin(
      memberships,
      and(eq(memberships.userId, sessions.userId), eq(memberships.workspaceId, sessions.workspaceId)),
    )
    .where(and(eq(sessions.id, id), gt(sessions.expiresAt, new Date())))
    .limit(1);
  const r = rows[0];
  if (!r || r.u.disabled || !r.m.active) return null;
  return {
    sessionId: id,
    user: { id: r.u.id, email: r.u.email, name: r.u.name, locale: r.u.locale },
    workspace: r.w,
    role: r.m.role,
    teamId: r.m.teamId,
  };
});

/** For pages: redirects to /login when unauthenticated. */
export async function requireSession(perm?: Permission) {
  const s = await getSession();
  if (!s) redirect("/login");
  if (perm && !can(s.role, perm)) redirect("/?denied=1");
  return s;
}

export class AuthError extends Error {
  constructor(message = "Not allowed") {
    super(message);
  }
}

/** For server actions and route handlers: throws instead of redirecting. */
export async function authorize(perm?: Permission) {
  const s = await getSession();
  if (!s) throw new AuthError("Your session has expired. Sign in again.");
  if (perm && !can(s.role, perm)) throw new AuthError("Your role doesn't allow this action.");
  return s;
}
