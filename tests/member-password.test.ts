import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { eq, inArray } from "drizzle-orm";
import type { SessionContext } from "@/lib/auth/session";

const { session } = vi.hoisted(() => ({ session: {} as SessionContext }));
vi.mock("@/lib/auth/session", async (original) => ({ ...(await original<object>()), authorize: async () => session }));
vi.mock("@/lib/audit", () => ({ audit: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

import { db } from "@/lib/db";
import { verifyPassword } from "@/lib/auth/password";
import { memberships, sessions, users, workspaces } from "@/lib/db/schema";
import { setMemberPassword } from "@/server/settings-actions";

const made = { ws: [] as string[], users: [] as string[] };
const good = "new-password-1";
const workspace = async () => {
  const [w] = await db.insert(workspaces).values({ name: "PW", slug: crypto.randomUUID() }).returning();
  made.ws.push(w!.id);
  return w!;
};
const member = async (workspaceId: string, role: "OWNER" | "ADMIN" | "AGENT") => {
  const [u] = await db.insert(users).values({ email: `${crypto.randomUUID()}@test.ma`, name: role, passwordHash: "x" }).returning();
  made.users.push(u!.id);
  await db.insert(memberships).values({ workspaceId, userId: u!.id, role });
  return u!;
};
const hash = async (id: string) => (await db.select().from(users).where(eq(users.id, id)))[0]!.passwordHash;

beforeAll(async () => {
  const w = await workspace();
  Object.assign(session, { sessionId: "s", workspace: w, user: await member(w.id, "ADMIN"), teamId: null });
});
beforeEach(() => void (session.role = "ADMIN"));
afterAll(async () => {
  await db.delete(workspaces).where(inArray(workspaces.id, made.ws));
  await db.delete(users).where(inArray(users.id, made.users));
});

it("sets the password and signs the member out everywhere", async () => {
  const u = await member(session.workspace.id, "AGENT");
  await db.insert(sessions).values({ id: crypto.randomUUID(), userId: u.id, workspaceId: session.workspace.id, expiresAt: new Date(Date.now() + 1e6) });
  expect((await setMemberPassword(u.id, good)).ok).toBe(true);
  expect(await verifyPassword(good, await hash(u.id))).toBe(true);
  expect(await db.select().from(sessions).where(eq(sessions.userId, u.id))).toHaveLength(0);
});

it("refuses weak passwords, owners, outsiders and people shared with another workspace", async () => {
  const other = await workspace();
  const [agent, owner, outsider, shared] = [await member(session.workspace.id, "AGENT"), await member(session.workspace.id, "OWNER"), await member(other.id, "AGENT"), await member(session.workspace.id, "AGENT")];
  await db.insert(memberships).values({ workspaceId: other.id, userId: shared.id, role: "OWNER" });
  expect((await setMemberPassword(agent.id, "short")).ok).toBe(false);
  for (const u of [owner, outsider, shared, session.user]) expect((await setMemberPassword(u.id, good)).ok).toBe(false);
  for (const u of [agent, owner, outsider, shared]) expect(await hash(u.id)).toBe("x");
});
